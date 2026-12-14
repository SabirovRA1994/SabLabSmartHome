"""Browse _syncleo._udp from HA host; print MAC/IP/port/pubkey."""
import sys
import time

from zeroconf import ServiceBrowser, ServiceListener, Zeroconf

SERVICE = "_syncleo._udp.local."


def norm_mac(value: str) -> str:
    hex_only = "".join(c for c in (value or "").lower() if c in "0123456789abcdef")
    if len(hex_only) != 12:
        return (value or "").lower()
    return ":".join(hex_only[i : i + 2] for i in range(0, 12, 2))


class Listener(ServiceListener):
    def __init__(self):
        self.seen = []

    def add_service(self, zc, t, name):
        self._p(zc, t, name)

    def update_service(self, zc, t, name):
        self._p(zc, t, name)

    def remove_service(self, zc, t, name):
        pass

    def _p(self, zc, t, name):
        info = zc.get_service_info(t, name, timeout=4000)
        if not info:
            print(f"UNRESOLVED {name}")
            return
        props = {
            (k.decode() if isinstance(k, bytes) else k): (
                v.decode() if isinstance(v, bytes) else v
            )
            for k, v in (info.properties or {}).items()
        }
        addrs = info.parsed_addresses()
        print(
            f"NAME={name} addrs={addrs} port={info.port} "
            f"macaddr={props.get('macaddr')!r} mac_norm={norm_mac(props.get('macaddr') or '')} "
            f"devtype={props.get('devtype')} firmware={props.get('firmware')} "
            f"pubkey_len={len(props.get('public') or '')}"
        )
        self.seen.append(name)


def main() -> None:
    timeout = int(sys.argv[1]) if len(sys.argv) > 1 else 12
    print(f"browse {SERVICE} {timeout}s")
    zc = Zeroconf()
    listener = Listener()
    ServiceBrowser(zc, SERVICE, listener)
    try:
        time.sleep(timeout)
        # unicast-style lookup by compact MAC
        for mac in ("0ad1f980c8d0", "0ad1f9c499b0"):
            name = f"{mac}.{SERVICE}"
            info = zc.get_service_info(SERVICE, name, timeout=3000)
            print(f"DIRECT {name} -> {info is not None}")
            if info:
                print(f"  addrs={info.parsed_addresses()} port={info.port}")
    finally:
        zc.close()
    print(f"seen={len(listener.seen)}")


if __name__ == "__main__":
    main()
