"""Blocking ASP-100 client: mDNS discovery + authenticated read/write.

All methods are synchronous (UDP + a short listen) and are intended to be run
from HA via hass.async_add_executor_job. Each call opens a fresh ECDH session
and authenticates with the stored token — stateless and robust for polling.
"""

from __future__ import annotations

import ipaddress
import logging
import socket
import struct
import time
from pathlib import Path

from zeroconf import ServiceBrowser, ServiceListener, Zeroconf

from .commands import (
    CMD_AMOUNT,
    CMD_MODE,
    CMD_SPEED,
    CMD_TARGET_TEMPERATURE,
    CMD_VOLUME,
    decode_state,
    encode_temp,
)
from .const import DEFAULT_PORT
from .protocol import CMD_TIMESYNC, TYPE_CMD, Session, parse_handshake_reply

_LOGGER = logging.getLogger(__name__)

SERVICE_TYPE = "_syncleo._udp.local."
MDNS_PORT = 5353
DNS_TYPE_A = 1
DNS_TYPE_TXT = 16
DNS_TYPE_SRV = 33
DNS_CLASS_IN_QU = 0x8001


def _mac_hex(mac: str) -> str:
    return "".join(c for c in (mac or "").lower() if c in "0123456789abcdef")


def _macs_equal(left: str, right: str) -> bool:
    """Treat DHCP 'locally administered' bit as the same NIC.

    Routers often list 0A:d1:f9:… while the breezer advertises 08:d1:f9:… (bit 0x02).
    """
    a, b = _mac_hex(left), _mac_hex(right)
    if len(a) != 12 or len(b) != 12:
        return False
    ba, bb = bytes.fromhex(a), bytes.fromhex(b)
    if ba == bb:
        return True
    return (ba[0] & ~0x02) == (bb[0] & ~0x02) and ba[1:] == bb[1:]


class AuthError(Exception):
    """Device rejected our token (returned a zero token)."""


class DeviceUnavailable(Exception):
    """Device not found on the network or not responding."""


def _is_ipv4(addr: str | None) -> bool:
    if not addr:
        return False
    try:
        ipaddress.IPv4Address(addr)
        return True
    except ValueError:
        return False


def _sanitize_ipv4_host(host: str | None) -> str | None:
    """Keep IPv4 / hostname values usable with AF_INET sockets; reject IPv6."""
    clean = (host or "").strip()
    if not clean or ":" in clean:
        return None
    return clean


def _info_to_dev(info) -> dict | None:
    if not info:
        return None
    props = {
        (k.decode() if isinstance(k, bytes) else k): (
            v.decode() if isinstance(v, bytes) else v
        )
        for k, v in (info.properties or {}).items()
    }
    addrs = info.parsed_addresses()
    ipv4 = next((a for a in addrs if _is_ipv4(a)), None)
    if not ipv4:
        return None
    return {
        "ip": ipv4,
        "port": info.port,
        "pubkey": props.get("public", ""),
        "macaddr": props.get("macaddr", ""),
    }


def _mac_variants(mac: str) -> list[str]:
    hex_mac = _mac_hex(mac)
    if len(hex_mac) != 12:
        return [hex_mac] if hex_mac else []
    flipped = f"{int(hex_mac[:2], 16) ^ 0x02:02x}{hex_mac[2:]}"
    return [hex_mac] if flipped == hex_mac else [hex_mac, flipped]


def _encode_dns_name(name: str) -> bytes:
    parts = [p.encode("ascii") for p in name.rstrip(".").split(".") if p]
    return b"".join(bytes([len(p)]) + p for p in parts) + b"\x00"


def _build_mdns_query(name: str, qtype: int) -> bytes:
    header = struct.pack("!HHHHHH", 0, 0, 1, 0, 0, 0)
    return header + _encode_dns_name(name) + struct.pack("!HH", qtype, DNS_CLASS_IN_QU)


def _skip_dns_name(data: bytes, offset: int) -> int:
    length = len(data)
    jumped = False
    steps = 0
    while offset < length and steps < 64:
        steps += 1
        label_len = data[offset]
        if label_len == 0:
            return offset + 1
        if (label_len & 0xC0) == 0xC0:
            return offset + 2
        offset += 1 + label_len
    return length if not jumped else offset


def _parse_mdns_reply(data: bytes, sender_ip: str) -> dict | None:
    """Parse minimal TXT/SRV/A records from a raw unicast mDNS reply."""
    if len(data) < 12:
        return None
    _txid, flags, qdcount, ancount, nscount, arcount = struct.unpack("!HHHHHH", data[:12])
    if (flags & 0x8000) == 0:
        return None  # query, not response
    offset = 12
    for _ in range(qdcount):
        offset = _skip_dns_name(data, offset) + 4
        if offset > len(data):
            return None

    props: dict[str, str] = {}
    port = DEFAULT_PORT
    ip = sender_ip

    total_rrs = ancount + nscount + arcount
    for _ in range(total_rrs):
        if offset >= len(data):
            break
        offset = _skip_dns_name(data, offset)
        if offset + 10 > len(data):
            break
        rtype, _rclass, _ttl, rdlength = struct.unpack("!HHIH", data[offset : offset + 10])
        offset += 10
        rdata_end = offset + rdlength
        if rdata_end > len(data):
            break

        if rtype == DNS_TYPE_TXT:
            pos = offset
            while pos < rdata_end:
                seg_len = data[pos]
                pos += 1
                if pos + seg_len > rdata_end:
                    break
                seg = data[pos : pos + seg_len].decode("utf-8", "replace")
                pos += seg_len
                if "=" in seg:
                    k, v = seg.split("=", 1)
                    props[k.strip()] = v.strip()
        elif rtype == DNS_TYPE_SRV and rdlength >= 6:
            _prio, _weight, srv_port = struct.unpack("!HHH", data[offset : offset + 6])
            if srv_port > 0:
                port = srv_port
        elif rtype == DNS_TYPE_A and rdlength == 4:
            cand = socket.inet_ntoa(data[offset : offset + 4])
            if cand != "0.0.0.0":
                ip = cand

        offset = rdata_end

    pubkey = props.get("public", "")
    if len(pubkey) != 64 or not _is_ipv4(ip):
        return None
    return {
        "ip": ip,
        "port": port,
        "pubkey": pubkey,
        "macaddr": props.get("macaddr", ""),
    }


def _unicast_probe_ips(
    ips: list[str],
    mac: str,
    host: str | None = None,
    timeout: float = 2.0,
) -> dict | None:
    """Query candidate IPv4 hosts directly over unicast UDP 5353 (no multicast required)."""
    clean_ips = list(dict.fromkeys(ip for ip in ips if _is_ipv4(ip)))
    if not clean_ips:
        return None
    variants = _mac_variants(mac)
    if not variants:
        return None

    queries = []
    for compact in variants:
        service_name = f"{compact}.{SERVICE_TYPE}"
        queries.append(_build_mdns_query(service_name, DNS_TYPE_TXT))
        queries.append(_build_mdns_query(service_name, DNS_TYPE_SRV))

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    try:
        sock.settimeout(0.25)
        for target_ip in clean_ips:
            for q in queries:
                try:
                    sock.sendto(q, (target_ip, MDNS_PORT))
                except OSError:
                    continue

        end = time.time() + timeout
        while time.time() < end:
            try:
                data, addr = sock.recvfrom(4096)
            except socket.timeout:
                continue
            except OSError:
                break
            dev = _parse_mdns_reply(data, addr[0])
            if not dev:
                continue
            if host and dev["ip"] == host:
                return dev
            if _macs_equal(dev.get("macaddr") or "", mac):
                return dev
    finally:
        sock.close()
    return None


def _arp_candidates(mac: str) -> list[str]:
    """Return IPv4 addresses matching mac in Linux /proc/net/arp (if available)."""
    arp_path = Path("/proc/net/arp")
    if not arp_path.is_file():
        return []
    matches: list[str] = []
    try:
        for line in arp_path.read_text(encoding="utf-8", errors="ignore").splitlines()[1:]:
            cols = line.split()
            if len(cols) >= 4 and _macs_equal(cols[3], mac):
                matches.append(cols[0])
    except OSError:
        return []
    return matches


def _primary_lan_ip() -> str | None:
    """Detect the primary LAN IPv4 address used to reach the local network."""
    for target in ("192.168.1.1", "10.0.0.1", "1.1.1.1"):
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect((target, 80))
            local_ip = sock.getsockname()[0]
            addr = ipaddress.IPv4Address(local_ip)
            if addr.is_private and not addr.is_loopback:
                return local_ip
        except OSError:
            continue
        finally:
            sock.close()
    return None


def _lan_subnet_sweep_ips(exclude: set[str]) -> list[str]:
    """Return /24 LAN neighbor IPv4 addresses for unicast mDNS fallback."""
    local_ip = _primary_lan_ip()
    if not local_ip:
        return []
    net = ipaddress.IPv4Network(f"{local_ip}/24", strict=False)
    skip = set(exclude) | {local_ip}
    return [str(ip) for ip in net.hosts() if str(ip) not in skip]


def _discover(
    mac: str,
    host: str | None = None,
    timeout: float = 6.0,
    zeroconf: Zeroconf | None = None,
) -> dict | None:
    """Resolve a device by MAC (or IP) -> ip, port, pubkey (hex).

    Works even when LAN multicast (224.0.0.251:5353) is blocked/dropped:
      1. Direct unicast UDP 5353 query to known `host` (if set)
      2. Shared Home Assistant Zeroconf (or standalone Zeroconf if running outside HA)
      3. Direct unicast UDP 5353 to ARP-table MAC match (/proc/net/arp)
      4. Fast unicast UDP 5353 sweep of the primary /24 LAN subnet
    """
    mac = mac.lower().replace("-", ":")
    host = _sanitize_ipv4_host(host)

    # 1. Direct unicast query to known IP — fastest & immune to broken multicast.
    if host:
        dev = _unicast_probe_ips([host], mac, host=host, timeout=2.0)
        if dev:
            _LOGGER.debug("ASP-100 %s resolved via direct unicast to %s", mac, host)
            return dev

    # 2. Standard mDNS via HA's shared Zeroconf (avoid spawning duplicate Zeroconf inside HA).
    found: dict = {}

    def _accept(dev: dict | None) -> None:
        if not dev or "ip" in found:
            return
        if host and dev["ip"] == host:
            found.update(dev)
            return
        if _macs_equal(dev.get("macaddr") or "", mac):
            found.update(dev)

    class _L(ServiceListener):
        def add_service(self, zc, t, name):
            self._h(zc, t, name)

        def update_service(self, zc, t, name):
            self._h(zc, t, name)

        def remove_service(self, zc, t, name):
            pass

        def _h(self, zc, t, name):
            _accept(_info_to_dev(zc.get_service_info(t, name, timeout=2000)))

    owns_zc = zeroconf is None
    zc = zeroconf if zeroconf is not None else Zeroconf()
    browser = None
    try:
        for compact in _mac_variants(mac):
            _accept(
                _info_to_dev(
                    zc.get_service_info(SERVICE_TYPE, f"{compact}.{SERVICE_TYPE}", timeout=1500)
                )
            )
        if "ip" not in found:
            browser = ServiceBrowser(zc, SERVICE_TYPE, _L())
            end = time.time() + min(timeout, 4.0)
            while time.time() < end and "ip" not in found:
                time.sleep(0.2)
    except Exception as exc:  # noqa: BLE001
        _LOGGER.debug("ASP-100 %s Zeroconf lookup error: %s", mac, exc)
    finally:
        if browser is not None:
            try:
                browser.cancel()
            except Exception:  # noqa: BLE001
                pass
        if owns_zc:
            zc.close()

    if "ip" in found:
        return found

    # 3. Unicast probe against ARP-table IP matching the breezer MAC.
    arp_ips = _arp_candidates(mac)
    if arp_ips:
        dev = _unicast_probe_ips(arp_ips, mac, host=None, timeout=2.0)
        if dev:
            _LOGGER.info("ASP-100 %s resolved via ARP+unicast at %s", mac, dev["ip"])
            return dev

    # 4. Unicast /24 LAN sweep on UDP 5353 — finds breezers even when multicast is completely dead.
    tried = set(arp_ips) | ({host} if host else set())
    sweep_ips = _lan_subnet_sweep_ips(tried)
    if sweep_ips:
        dev = _unicast_probe_ips(sweep_ips, mac, host=None, timeout=2.5)
        if dev:
            _LOGGER.info("ASP-100 %s resolved via LAN unicast sweep at %s", mac, dev["ip"])
            return dev

    return None


class Asp100Device:
    """High-level client for one breezer."""

    def __init__(
        self,
        mac: str,
        token: str,
        host: str | None = None,
        port: int = DEFAULT_PORT,
        pubkey: str | None = None,
        zeroconf: Zeroconf | None = None,
    ) -> None:
        self._mac = mac
        self._token = bytes.fromhex(token)
        self._host = _sanitize_ipv4_host(host)
        self._port = int(port) if port else DEFAULT_PORT
        clean_pub = (pubkey or "").strip()
        self._pubkey: bytes | None = bytes.fromhex(clean_pub) if len(clean_pub) == 64 else None
        self._zeroconf = zeroconf
        self.firmware: str | None = None

    @property
    def mac(self) -> str:
        return self._mac

    @property
    def host(self) -> str | None:
        return self._host

    @property
    def port(self) -> int:
        return self._port

    @property
    def pubkey_hex(self) -> str | None:
        return self._pubkey.hex() if self._pubkey is not None else None

    def _ensure_endpoint(self, force_rediscover: bool = False) -> None:
        """Discover ip + pubkey (cached). Pubkey only changes on factory reset."""
        self._host = _sanitize_ipv4_host(self._host)
        if not force_rediscover and self._pubkey is not None and self._host is not None:
            return
        hint_host = None if force_rediscover else self._host
        dev = _discover(self._mac, host=hint_host, zeroconf=self._zeroconf)
        if not dev or not dev.get("pubkey"):
            raise DeviceUnavailable(f"{self._mac} not found via mDNS or LAN unicast")
        if len(dev["pubkey"]) != 64:
            raise DeviceUnavailable("device not on encrypted protocol 2")
        resolved_host = _sanitize_ipv4_host(dev.get("ip"))
        if not resolved_host:
            raise DeviceUnavailable(f"{self._mac} resolved to non-IPv4 address {dev.get('ip')!r}")
        self._host = resolved_host
        self._port = dev["port"]
        self._pubkey = bytes.fromhex(dev["pubkey"])

    def _open_session(self):
        """Discover, ECDH, authenticate. Returns (sock, sess, dest, seq)."""
        self._host = _sanitize_ipv4_host(self._host)
        used_cached = self._pubkey is not None and self._host is not None
        self._ensure_endpoint(force_rediscover=False)
        for attempt in range(2):
            last_err: OSError | None = None
            sess = Session(self._pubkey)
            dest = (self._host, self._port)
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.settimeout(2.0)
            hs = sess.build_handshake(self._token)
            keep_open = False
            try:
                for _ in range(5):
                    try:
                        sock.sendto(hs, dest)
                    except OSError as err:
                        last_err = err
                        _LOGGER.warning(
                            "ASP-100 %s send error to %s:%s: %s",
                            self._mac,
                            self._host,
                            self._port,
                            err,
                        )
                        break
                    try:
                        while True:
                            data, _src = sock.recvfrom(4096)
                            parsed = sess.parse_frame(data)
                            if not parsed:
                                continue
                            seq, ftype, inner = parsed
                            if ftype == TYPE_CMD and inner:
                                sock.sendto(sess.build_ack(seq), dest)
                                if inner[0] == 0x00:
                                    reply = parse_handshake_reply(inner)
                                    if reply and not any(reply["token"]):
                                        raise AuthError("device rejected token")
                                    if reply:
                                        self.firmware = reply["firmware"]
                                        keep_open = True
                                        return sock, sess, dest, 1
                    except socket.timeout:
                        continue
                    except OSError as err:
                        last_err = err
                        _LOGGER.warning(
                            "ASP-100 %s recv error from %s:%s: %s",
                            self._mac,
                            self._host,
                            self._port,
                            err,
                        )
                        break
            finally:
                if not keep_open:
                    sock.close()
            if attempt == 0 and used_cached:
                # Cached IP or pubkey may be stale (e.g. DHCP changed IP); rediscover once.
                _LOGGER.warning(
                    "ASP-100 %s at cached %s:%s did not reply, rediscovering",
                    self._mac,
                    self._host,
                    self._port,
                )
                self._host = None
                self._pubkey = None
                self._ensure_endpoint(force_rediscover=True)
                used_cached = False
                continue
            if last_err is not None:
                self._host = None
                raise DeviceUnavailable(
                    f"network error talking to {dest[0]}:{dest[1]}: {last_err}"
                ) from last_err
            break
        raise DeviceUnavailable("no handshake reply")

    def _pump(self, sock, sess, dest, duration, frames) -> None:
        end = time.time() + duration
        sock.settimeout(0.5)
        while time.time() < end:
            try:
                data, _src = sock.recvfrom(4096)
            except socket.timeout:
                continue
            parsed = sess.parse_frame(data)
            if not parsed:
                continue
            seq, ftype, inner = parsed
            if ftype != TYPE_CMD or not inner:
                continue
            sock.sendto(sess.build_ack(seq), dest)
            frames[inner[0]] = inner[1:]

    # ---- public API (call via executor) ----
    def read_state(self, listen: float = 3.0) -> dict[str, object]:
        sock, sess, dest, seq = self._open_session()
        try:
            off_min = -(time.timezone // 60) if not time.daylight else -(time.altzone // 60)
            sock.sendto(sess.build_cmd(CMD_TIMESYNC, struct.pack("<ih", int(time.time()), off_min), seq), dest)
            frames: dict[int, bytes] = {}
            self._pump(sock, sess, dest, listen, frames)
            return decode_state(frames)
        except OSError as err:
            raise DeviceUnavailable(f"network error reading state: {err}") from err
        finally:
            sock.close()

    def _write(self, cmd: int, payload: bytes) -> None:
        sock, sess, dest, seq = self._open_session()
        try:
            sock.sendto(sess.build_cmd(cmd, payload, seq), dest)
            time.sleep(0.3)
            self._pump(sock, sess, dest, 1.0, {})  # drain echo
        except OSError as err:
            raise DeviceUnavailable(f"network error writing command: {err}") from err
        finally:
            sock.close()

    def set_speed(self, value: int) -> None:
        self._write(CMD_SPEED, bytes([value & 0xFF]))

    def set_mode(self, value: int) -> None:
        """Select operating program via CmdMode (0x01): 0=Off,1=Manual,2=Auto,
        3=Night,4=Turbo,5=Fan. Turbo is program 4 (firmware ~15 min timer)."""
        self._write(CMD_MODE, bytes([value & 0xFF]))

    def set_target_temperature(self, value: float) -> None:
        self._write(CMD_TARGET_TEMPERATURE, encode_temp(value))

    def set_bool(self, cmd: int, on: bool) -> None:
        """Generic on/off for boolean features (child lock, ionization, …)."""
        self._write(cmd, bytes([1 if on else 0]))

    def set_u8(self, cmd: int, value: int) -> None:
        self._write(cmd, bytes([value & 0xFF]))

    def set_melody(self, value: int) -> None:
        """Nature-sound theme (CmdAmount 0x0B, uint16 LE) plus speaker enable."""
        self._write(CMD_AMOUNT, struct.pack("<H", value & 0xFFFF))
        self._write(CMD_VOLUME, bytes([0 if value == 0 else 1]))
