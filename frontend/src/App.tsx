import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  AuthRequiredError,
  addCycleEntry,
  createVacuumSchedule,
  deleteCycleEntry,
  deleteVacuumSchedule,
  fetchCycleState,
  fetchMe,
  fetchShoppingOverview,
  fetchSnapshot,
  fetchTasks,
  fetchTaskTopics,
  fetchTrashStatus,
  fetchUiSettings,
  fetchUsers,
  fetchVacuumSchedules,
  formatFlag,
  formatValue,
  formatYesNo,
  isActive,
  login,
  logout,
  sendVoiceAudio,
  setRelay,
  setSensorValue,
  setTrashNeeded,
  toggleTask,
  toggleVacuumSchedule,
  updateCycleSettings,
  updateUiSetting,
  type AuthUser,
  type CreateVacuumScheduleInput,
  type CycleState,
  type FamilyUser,
  type HouseholdTask,
  type HumidifierRoom,
  type SensorState,
  type ShoppingOverview,
  type Snapshot,
  type TaskTopic,
  type TrashStatus,
  type VacuumSchedule,
  type VoiceCommandResult,
} from './api'
import {
  HomeAgendaCard,
  NotesPage,
  ShoppingPage,
  TasksPage,
  TaskTopicsSettingsCard,
  TrashDoorAlertModal,
  playTrashChime,
} from './CompanionBlocks'
import { airLevelFromPpm, houseAir, readPpm, useAlertStartedAt, type AirLevel } from './alerts'
import {
  createEmptyGuestOverrides,
  createGuestShoppingOverview,
  createGuestTasks,
  createGuestTaskTopics,
  createGuestTrash,
  createGuestUsers,
  createGuestVacuumSchedules,
  hasGuestOverrides,
  mergeGuestOverrides,
  type GuestOverrides,
} from './guestDemo'
import { CycleIndicatorDot, CycleSettingsCard, CycleTrackerModal } from './CycleTracker'
import { MarkdownView } from './MarkdownView'
import { MQTT_TOPIC_GROUPS } from './mqttCatalog'
import { useScreenWakeLock } from './wakeLock'
import { startWavRecorder, type WavRecorderHandle } from './wavRecorder'
import {
  IconBattery,
  IconBolt,
  IconBulb,
  IconCart,
  IconCheck,
  IconClose,
  IconCo2,
  IconDesktop,
  IconDrop,
  IconFan,
  IconFloor,
  IconGas,
  IconGear,
  IconHome,
  IconLeak,
  IconLogout,
  IconLux,
  IconMeter,
  IconMic,
  IconMoon,
  IconMotion,
  IconNote,
  IconPlug,
  IconRadiator,
  IconRain,
  IconRefresh,
  IconShield,
  IconSound,
  IconSparkles,
  IconSun,
  IconSunrise,
  IconSunset,
  IconThermo,
  IconTrash,
  IconVacuum,
  IconValve,
  IconWind,
} from './icons'

type Page = 'home' | 'shopping' | 'tasks' | 'notes' | 'system'
type SystemTab = 'info' | 'settings'

const LIGHTS = [
  { id: 'kitchen', label: 'Кухня' },
  { id: 'kitchen-rz', label: 'Кухня РЗ' },
  { id: 'corridor', label: 'Коридор' },
  { id: 'bedroom-sconce', label: 'Спальня, бра' },
  { id: 'bedroom', label: 'Спальня' },
  { id: 'bathroom', label: 'Ванная' },
  { id: 'bathroom-mirror', label: 'Зеркало' },
  { id: 'kids', label: 'Детская' },
  { id: 'living', label: 'Гостиная' },
] as const

const ROOMS = [
  {
    id: 'kitchen',
    title: 'Кухня',
    lights: [
      { id: 'kitchen', label: 'Стол' },
      { id: 'kitchen-rz', label: 'РЗ' },
    ],
  },
  {
    id: 'corridor',
    title: 'Коридор',
    lights: [{ id: 'corridor', label: 'Свет' }],
  },
  {
    id: 'bedroom',
    title: 'Спальня',
    lights: [
      { id: 'bedroom', label: 'Основной' },
      { id: 'bedroom-sconce', label: 'Бра' },
    ],
  },
  {
    id: 'kids',
    title: 'Детская',
    lights: [{ id: 'kids', label: 'Свет' }],
  },
  {
    id: 'bathroom',
    title: 'Ванная',
    lights: [
      { id: 'bathroom', label: 'Основной' },
      { id: 'bathroom-mirror', label: 'Зеркало' },
    ],
  },
  {
    id: 'living',
    title: 'Гостиная',
    lights: [{ id: 'living', label: 'Свет' }],
  },
] as const

const FLOORS = [
  {
    id: 'floor-bath-wall',
    label: 'Стена в ванной',
    setpoint: 'floor-bath-wall-setpoint',
    run: 'floor-bath-wall-run',
  },
  {
    id: 'floor-bath',
    label: 'Пол в ванной',
    setpoint: 'floor-bath-setpoint',
    run: 'floor-bath-run',
  },
  {
    id: 'floor-hall',
    label: 'Пол в коридоре',
    setpoint: 'floor-hall-setpoint',
    run: 'floor-hall-run',
  },
] as const

const FLOOR_IDS = new Set<string>(FLOORS.map((floor) => floor.id))
const BREEZER_BED = {
  id: 'asp100-bed',
  title: 'Приточка, спальня',
  prefix: 'asp100-bed',
  autoRelayId: 'vent-auto-bed',
  autoStatusId: 'vent-auto-bed-status',
} as const
const BREEZER_KIDS = {
  id: 'asp100-kids',
  title: 'Приточка, детская',
  prefix: 'asp100-kids',
  autoRelayId: 'vent-auto-kids',
  autoStatusId: 'vent-auto-kids-status',
} as const
const BREEZERS = [BREEZER_BED, BREEZER_KIDS] as const
const TRV_BED = {
  id: 'trv-bed',
  title: 'Радиатор, спальня',
  shortTitle: 'Радиатор, спальня',
  setpoint: 'trv-bed-setpoint',
  temp: 'trv-bed-temp',
  run: 'trv-bed-run',
  lockRelayId: 'trv-bed-lock',
  battery: 'zb-bat-trv-bed',
} as const
const TRV_KIDS = {
  id: 'trv-kids',
  title: 'Радиатор, детская',
  shortTitle: 'Радиатор, детская',
  setpoint: 'trv-kids-setpoint',
  temp: 'trv-kids-temp',
  run: 'trv-kids-run',
  lockRelayId: 'trv-kids-lock',
  battery: 'zb-bat-trv-kids',
} as const
const TRV_KITCHEN = {
  id: 'trv-kitchen',
  title: 'Радиатор, кухня',
  shortTitle: 'Радиатор, кухня',
  setpoint: 'trv-kitchen-setpoint',
  temp: 'trv-kitchen-temp',
  run: 'trv-kitchen-run',
  lockRelayId: 'trv-kitchen-lock',
  battery: 'zb-bat-trv-kitchen',
} as const
const TRVS = [TRV_BED, TRV_KIDS, TRV_KITCHEN] as const
const TRV_LOCK_IDS = new Set<string>(TRVS.map((trv) => trv.lockRelayId))
const HVAC_RELAY_IDS = new Set<string>([...FLOOR_IDS, ...BREEZERS.map((item) => item.id)])

const ZIGBEE_BATTERIES = [
  { id: 'zb-bat-trv-bed', label: 'Радиатор, спальня', group: 'Термостат' },
  { id: 'zb-bat-trv-kids', label: 'Радиатор, детская', group: 'Термостат' },
  { id: 'zb-bat-trv-kitchen', label: 'Радиатор, кухня', group: 'Термостат' },
  { id: 'zb-bat-door', label: 'Датчик двери', group: 'Дверь' },
  { id: 'zb-bat-leak-bath', label: 'Протечка, ванная', group: 'Протечка' },
  { id: 'zb-bat-leak-kitchen', label: 'Протечка, кухня', group: 'Протечка' },
  { id: 'zb-bat-double-switch', label: 'Выключатель 2-кл.', group: 'Выключатель' },
  { id: 'zb-bat-btn1', label: 'Кнопка 1', group: 'Кнопка' },
  { id: 'zb-bat-btn2', label: 'Кнопка 2', group: 'Кнопка' },
  { id: 'zb-bat-btn3', label: 'Кнопка 3 (ванная)', group: 'Кнопка' },
] as const
const ASP100_PRESETS = [
  { id: 'manual', label: 'Ручной' },
  { id: 'turbo', label: 'Турбо' },
  { id: 'fan', label: 'Обдув' },
] as const
const ASP100_MELODIES = [
  { id: 'mute', label: 'Выкл' },
  { id: 'rainstorm', label: 'Ливень' },
  { id: 'surf', label: 'Прибой' },
  { id: 'forest', label: 'Лес' },
  { id: 'birdsong', label: 'Птицы' },
  { id: 'bonfire', label: 'Костёр' },
] as const
const ASP100_SPEEDS = [1, 2, 3, 4, 5, 6, 7] as const
const HUMIDIFIER_FANS = [
  { id: 'auto', label: 'Авто' },
  { id: '1', label: '1' },
  { id: '2', label: '2' },
  { id: '3', label: '3' },
] as const
const HUMIDIFIER_BRIGHTNESS = [
  { id: 'off', label: 'Выкл' },
  { id: 'dim', label: 'Тускло' },
  { id: 'bright', label: 'Ярко' },
] as const
const HUMIDIFIER_ROOMS: { id: HumidifierRoom; label: string }[] = [
  { id: 'bed', label: 'Спальня' },
  { id: 'liv', label: 'Гостиная' },
  { id: 'kitchen', label: 'Кухня' },
  { id: 'bath', label: 'Ванная' },
  { id: 'separate', label: 'Отдельно' },
]

function parseHumidifierRoom(raw?: string | null): HumidifierRoom {
  if (raw === 'bed' || raw === 'liv' || raw === 'kitchen' || raw === 'bath' || raw === 'separate') {
    return raw
  }
  return 'bed'
}

function formatHumidifierFan(value?: string): string {
  const clean = (value ?? '').trim().toLowerCase()
  if (clean === 'auto') return 'Авто'
  if (clean === '1' || clean === '2' || clean === '3') return `ск. ${clean}`
  return clean || '—'
}

function formatHumidifierBrightness(value?: string): string {
  const clean = (value ?? '').trim().toLowerCase()
  const match = HUMIDIFIER_BRIGHTNESS.find((item) => item.id === clean)
  return match?.label ?? (clean || '—')
}

type PendingVerification = {
  key: string
  label: string
  checkAfterMs: number
  verify: (snap: Snapshot) => { ok: boolean; actual: string }
}

type CommandWarning = {
  key: string
  text: string
  verify?: (snap: Snapshot) => { ok: boolean; actual: string }
}

function sensorCommandLabel(id: string, value: string): string | null {
  if (id === 'asp100-kids-speed') return `Приточка (детская): скорость ${value}`
  if (id === 'asp100-bed-speed') return `Приточка (спальня): скорость ${value}`
  if (id === 'asp100-kids-preset') return `Приточка (детская): режим «${formatAsp100Preset(value)}»`
  if (id === 'asp100-bed-preset') return `Приточка (спальня): режим «${formatAsp100Preset(value)}»`
  if (id === 'asp100-kids-setpoint') return `Приточка (детская): уставка ${value} °C`
  if (id === 'asp100-bed-setpoint') return `Приточка (спальня): уставка ${value} °C`
  if (id === 'floor-bath-setpoint') return `Тёплый пол (ванная): ${value} °C`
  if (id === 'floor-bath-wall-setpoint') return `Тёплая стена (ванная): ${value} °C`
  if (id === 'floor-hall-setpoint') return `Тёплый пол (прихожая): ${value} °C`
  if (id === 'trv-bed-setpoint') return `Радиатор (спальня): ${value} °C`
  if (id === 'trv-kids-setpoint') return `Радиатор (детская): ${value} °C`
  if (id === 'trv-kitchen-setpoint') return `Радиатор (кухня): ${value} °C`
  if (id === 'humidifier-target') return `Увлажнитель: уставка ${value}%`
  if (id === 'humidifier-fan') return `Увлажнитель: скорость «${formatHumidifierFan(value)}»`
  if (id === 'humidifier-brightness') return `Увлажнитель: подсветка «${formatHumidifierBrightness(value)}»`
  return null
}

function relayCommandLabel(id: string, nextOn: boolean): string | null {
  const action = nextOn ? 'включение' : 'выключение'
  if (id === 'asp100-kids') return `Приточка (детская): ${action}`
  if (id === 'asp100-bed') return `Приточка (спальня): ${action}`
  const lockAction = nextOn ? 'блокировка от детей' : 'снятие блокировки'
  if (id === 'trv-bed-lock') return `Радиатор (спальня): ${lockAction}`
  if (id === 'trv-kids-lock') return `Радиатор (детская): ${lockAction}`
  if (id === 'trv-kitchen-lock') return `Радиатор (кухня): ${lockAction}`
  if (id === 'humidifier-power') return `Увлажнитель: ${action}`
  if (id === 'humidifier-dry') return `Увлажнитель (сушка): ${action}`
  if (id === 'humidifier-buzzer') return `Увлажнитель (звук): ${action}`
  if (id === 'humidifier-lock') return `Увлажнитель: ${lockAction}`
  if (id === 'air-out') return nextOn ? 'Сценарий «Проветрить»: запуск' : 'Сценарий «Проветрить»: стоп'
  if (id === 'new-year') return `Сценарий «С наступающим»: ${action}`
  return null
}

function valuesMatch(expected: string, actual: string): boolean {
  const e = expected.trim().toLowerCase()
  const a = actual.trim().toLowerCase()
  if (e === a) {
    return true
  }
  const en = Number(e)
  const an = Number(a)
  return Number.isFinite(en) && Number.isFinite(an) && e !== '' && a !== '' && en === an
}

function formatActualSensor(id: string, value: string): string {
  const clean = value.trim()
  if (!clean) {
    return 'нет данных'
  }
  if (id.endsWith('-preset')) {
    return formatAsp100Preset(clean)
  }
  if (id.endsWith('-setpoint')) {
    return `${clean} °C`
  }
  if (id === 'humidifier-target') {
    return `${clean}%`
  }
  if (id === 'humidifier-fan') {
    return formatHumidifierFan(clean)
  }
  if (id === 'humidifier-brightness') {
    return formatHumidifierBrightness(clean)
  }
  return clean
}

function heatingValue(on: boolean) {
  return on ? 'heat' : 'off'
}

function formatRunState(value?: string) {
  const normalized = (value ?? '').trim().toLowerCase()
  if (!normalized) {
    return '—'
  }
  if (normalized === 'heat') {
    return 'нагрев'
  }
  if (normalized === 'idle') {
    return 'ожидание'
  }
  return value ?? '—'
}

function formatClock(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return {
    date: `${pad(date.getDate())}-${pad(date.getMonth() + 1)}-${date.getFullYear()}`,
    time: `${pad(date.getHours())}-${pad(date.getMinutes())}`,
    iso: date.toISOString(),
    localIso: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    nowMs: date.getTime(),
  }
}

function formatCountdown(endsAtMs: number, nowMs: number): string {
  if (!Number.isFinite(endsAtMs) || endsAtMs <= nowMs) {
    return ''
  }
  const totalSec = Math.ceil((endsAtMs - nowMs) / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function useClock() {
  const [now, setNow] = useState(() => formatClock(new Date()))
  useEffect(() => {
    const tick = () => setNow(formatClock(new Date()))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function App() {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined)
  const isGuest = user?.role === 'guest'
  const [page, setPage] = useState<Page>('home')
  const [systemTab, setSystemTab] = useState<SystemTab>('info')
  const [tasksTab, setTasksTab] = useState<'tasks' | 'calendar'>('tasks')
  const [togglingHomeTaskId, setTogglingHomeTaskId] = useState<number | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const liveSnapshotRef = useRef<Snapshot | null>(null)
  const guestOverridesRef = useRef<GuestOverrides>(createEmptyGuestOverrides())
  const [guestDemoDirty, setGuestDemoDirty] = useState(false)
  const [familyUsers, setFamilyUsers] = useState<FamilyUser[]>([])
  const [selectedUserId, setSelectedUserId] = useState<number | undefined>(() => {
    try {
      const saved = window.localStorage.getItem('sablab_actor_user_id')
      const parsed = saved ? Number(saved) : NaN
      return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
    } catch {
      return undefined
    }
  })
  const [shoppingOverview, setShoppingOverview] = useState<ShoppingOverview | null>(null)
  const [tasks, setTasks] = useState<HouseholdTask[]>([])
  const [taskTopics, setTaskTopics] = useState<TaskTopic[]>([])
  const [vacuumSchedules, setVacuumSchedules] = useState<VacuumSchedule[]>([])
  const [humidifierRoom, setHumidifierRoom] = useState<HumidifierRoom>(() => {
    try {
      return parseHumidifierRoom(window.localStorage.getItem('sablab_humidifier_room'))
    } catch {
      return 'bed'
    }
  })
  const [cycleState, setCycleState] = useState<CycleState | null>(null)
  const [cycleModalOpen, setCycleModalOpen] = useState(false)
  const [cycleBusy, setCycleBusy] = useState(false)
  const [trash, setTrash] = useState<TrashStatus | null>(null)
  const [trashDoorBannerOpen, setTrashDoorBannerOpen] = useState(false)
  const lastSeenRemindedAt = useRef<string | null>(null)
  const prevTrashAlertActive = useRef(false)
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [toast, setToast] = useState('')
  const [commandWarnings, setCommandWarnings] = useState<CommandWarning[]>([])
  const pendingVerificationsRef = useRef<Map<string, PendingVerification>>(new Map())
  const [voicePhase, setVoicePhase] = useState<'idle' | 'recording' | 'processing'>('idle')
  const [voiceResult, setVoiceResult] = useState<VoiceCommandResult | null>(null)
  const [voiceElapsedSec, setVoiceElapsedSec] = useState(0)
  const [voiceDurationSec, setVoiceDurationSec] = useState<number | null>(null)
  const voiceStartedAtRef = useRef<number>(0)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const wavRecorderRef = useRef<WavRecorderHandle | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const voiceMeterStopRef = useRef<(() => number) | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const voiceCancelledRef = useRef(false)
  const [apiOk, setApiOk] = useState(true)
  const [dismissedLeak, setDismissedLeak] = useState(false)
  const [dismissedGas, setDismissedGas] = useState(false)
  useScreenWakeLock(true)

  const leakMode = snapshot?.relays['leakage-mode']?.on ?? false
  const gasAlarm = isActive(snapshot?.sensors['gas-threshold']?.value)
  const gasFault = isActive(snapshot?.sensors['gas-fault']?.value)
  const air = houseAir(snapshot)
  const showGas = gasAlarm || gasFault
  const alertStartedAt = useAlertStartedAt({
    offline: !apiOk,
    leak: leakMode,
    gas: showGas,
    air: air.level !== 'ok',
  })
  void alertStartedAt

  useEffect(() => {
    if (voicePhase !== 'processing') {
      return
    }
    const timer = window.setInterval(() => {
      setVoiceElapsedSec((Date.now() - voiceStartedAtRef.current) / 1000)
    }, 100)
    return () => window.clearInterval(timer)
  }, [voicePhase])

  useEffect(() => {
    if (!leakMode) {
      setDismissedLeak(false)
    }
  }, [leakMode])

  useEffect(() => {
    if (!gasAlarm) {
      setDismissedGas(false)
    }
  }, [gasAlarm])

  const showLeakAlert = page === 'home' && leakMode && !dismissedLeak
  const showGasAlert = page === 'home' && gasAlarm && !dismissedGas
  const homeAlert =
    page === 'home' && leakMode && gasAlarm
      ? 'both'
      : page === 'home' && leakMode
        ? 'leak'
        : page === 'home' && gasAlarm
          ? 'gas'
          : ''

  useEffect(() => {
    void fetchMe()
      .then((current) => {
        setUser(current)
      })
      .catch((err: unknown) => {
        setUser(null)
        setApiOk(false)
        setToast(err instanceof Error ? err.message : 'Нет связи с Command API')
      })
  }, [])

  useEffect(() => {
    if (!user) {
      return
    }
    if (isGuest) {
      const demoUsers = createGuestUsers()
      setFamilyUsers(demoUsers)
      setSelectedUserId(demoUsers[0]?.id)
      setShoppingOverview(createGuestShoppingOverview())
      setTasks(createGuestTasks())
      setTaskTopics(createGuestTaskTopics())
      setVacuumSchedules(createGuestVacuumSchedules())
      setCycleState(null)
      setCycleModalOpen(false)
      setTrash(createGuestTrash())
      return
    }
    let cancelled = false
    void fetchUsers()
      .then((list) => {
        if (cancelled) {
          return
        }
        setFamilyUsers(list)
        setSelectedUserId((current) => {
          if (current && list.some((u) => u.id === current)) {
            return current
          }
          return list[0]?.id
        })
      })
      .catch(() => {
        // Non-fatal if companion DB is offline
      })
    return () => {
      cancelled = true
    }
  }, [user, isGuest])

  function handleSelectFamilyUser(id: number) {
    setSelectedUserId(id)
    try {
      window.localStorage.setItem('sablab_actor_user_id', String(id))
    } catch {
      // Ignore storage quota / private mode
    }
  }

  function handleChangeHumidifierRoom(nextRoom: HumidifierRoom) {
    setHumidifierRoom(nextRoom)
    try {
      window.localStorage.setItem('sablab_humidifier_room', nextRoom)
    } catch {
      // Ignore storage quota / private mode
    }
    if (isGuest) {
      return
    }
    void updateUiSetting('humidifier_room', nextRoom).catch((err: unknown) => {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      // Ignore 404 when previewing against an older backend without /api/v1/settings/ui
      const msg = err instanceof Error ? err.message : ''
      if (msg && !msg.includes('404')) {
        setToast(msg)
      }
    })
  }

  async function handleAddCycleEntry(startDate?: string) {
    if (isGuest) {
      return
    }
    setCycleBusy(true)
    try {
      const updated = await addCycleEntry(startDate)
      setCycleState(updated)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось сохранить дату цикла')
    } finally {
      setCycleBusy(false)
    }
  }

  async function handleDeleteCycleEntry(id: number) {
    if (isGuest) {
      return
    }
    setCycleBusy(true)
    try {
      const updated = await deleteCycleEntry(id)
      setCycleState(updated)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось удалить запись цикла')
    } finally {
      setCycleBusy(false)
    }
  }

  async function handleUpdateCycleSettings(input: {
    cycleLengthDays?: number
    indicatorVisible?: boolean
  }) {
    if (isGuest) {
      return
    }
    setCycleBusy(true)
    try {
      const updated = await updateCycleSettings(input)
      setCycleState(updated)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось обновить настройки цикла')
    } finally {
      setCycleBusy(false)
    }
  }

  useEffect(() => {
    if (!user) {
      return
    }
    let cancelled = false
    async function load() {
      try {
        const data = await fetchSnapshot()
        if (!cancelled) {
          liveSnapshotRef.current = data
          setSnapshot(isGuest ? mergeGuestOverrides(data, guestOverridesRef.current) : data)
          setApiOk(true)
          setToast('')
          const now = Date.now()
          const pending = pendingVerificationsRef.current
          if (pending.size > 0) {
            const failed: CommandWarning[] = []
            const succeededKeys: string[] = []
            for (const [key, item] of pending.entries()) {
              if (now < item.checkAfterMs) {
                continue
              }
              const res = item.verify(data)
              pending.delete(key)
              if (res.ok) {
                succeededKeys.push(key)
              } else {
                failed.push({
                  key,
                  text: `${item.label} не применилась (фактически: ${res.actual}). Проверьте связь с устройством в Home Assistant.`,
                  verify: item.verify,
                })
              }
            }
            if (failed.length > 0 || succeededKeys.length > 0) {
              setCommandWarnings((current) => {
                const kept = current.filter(
                  (w) =>
                    !succeededKeys.includes(w.key) &&
                    !failed.some((f) => f.key === w.key) &&
                    !(w.verify && w.verify(data).ok),
                )
                return [...kept, ...failed]
              })
            }
          } else {
            // Auto-clear any previous warning once the device eventually reaches the expected state
            setCommandWarnings((current) => {
              if (current.length === 0) {
                return current
              }
              const next = current.filter((w) => !(w.verify && w.verify(data).ok))
              return next.length === current.length ? current : next
            })
          }
        }
      } catch (err) {
        if (cancelled) {
          return
        }
        if (err instanceof AuthRequiredError) {
          setUser(null)
          return
        }
        setApiOk(false)
        setToast(err instanceof Error ? err.message : 'Нет связи с Command API')
      }

      if (isGuest) {
        return
      }

      // Companion state (PostgreSQL) — kept isolated so hardware controls stay resilient
      try {
        const [shopData, tasksData, topicsData, trashData, vacData, uiData, cycleData] = await Promise.all([
          fetchShoppingOverview(),
          fetchTasks(),
          fetchTaskTopics().catch((err: unknown) => {
            if (err instanceof AuthRequiredError) {
              throw err
            }
            return null
          }),
          fetchTrashStatus(),
          fetchVacuumSchedules().catch((err: unknown) => {
            if (err instanceof AuthRequiredError) {
              throw err
            }
            return null
          }),
          fetchUiSettings().catch((err: unknown) => {
            if (err instanceof AuthRequiredError) {
              throw err
            }
            return null
          }),
          fetchCycleState().catch((err: unknown) => {
            if (err instanceof AuthRequiredError) {
              throw err
            }
            return null
          }),
        ])
        if (!cancelled) {
          setShoppingOverview(shopData)
          setTasks(tasksData)
          if (topicsData !== null) {
            setTaskTopics(topicsData)
          }
          setTrash(trashData)
          if (vacData !== null) {
            setVacuumSchedules(vacData)
          }
          if (uiData !== null && typeof uiData.humidifier_room === 'string') {
            const nextRoom = parseHumidifierRoom(uiData.humidifier_room)
            setHumidifierRoom(nextRoom)
            try {
              window.localStorage.setItem('sablab_humidifier_room', nextRoom)
            } catch {
              // ignore storage errors
            }
          }
          if (cycleData !== null) {
            setCycleState(cycleData)
          }
        }
      } catch (err) {
        if (!cancelled && err instanceof AuthRequiredError) {
          setUser(null)
        }
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 4000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [user, isGuest])

  useEffect(() => {
    if (!trash) {
      return
    }
    if (!trash.needed) {
      setTrashDoorBannerOpen(false)
      prevTrashAlertActive.current = false
      lastSeenRemindedAt.current = trash.lastRemindedAt
      return
    }
    const remindedChanged =
      Boolean(trash.lastRemindedAt) &&
      lastSeenRemindedAt.current !== null &&
      trash.lastRemindedAt !== lastSeenRemindedAt.current
    const alertRose = trash.alertActive && !prevTrashAlertActive.current

    if (lastSeenRemindedAt.current === null) {
      lastSeenRemindedAt.current = trash.lastRemindedAt
    } else if (remindedChanged) {
      lastSeenRemindedAt.current = trash.lastRemindedAt
    }
    prevTrashAlertActive.current = trash.alertActive

    if (alertRose || remindedChanged) {
      setTrashDoorBannerOpen(true)
      playTrashChime()
    }
  }, [trash])

  function queueSensorVerification(id: string, value: string, delayMs = 12000) {
    const label = sensorCommandLabel(id, value)
    if (!label) {
      return
    }
    const key = `sensor:${id}`
    setCommandWarnings((current) => current.filter((w) => w.key !== key))
    pendingVerificationsRef.current.set(key, {
      key,
      label,
      checkAfterMs: Date.now() + delayMs,
      verify: (snap) => {
        const actualRaw = snap.sensors[id]?.value ?? ''
        return {
          ok: valuesMatch(value, actualRaw),
          actual: formatActualSensor(id, actualRaw),
        }
      },
    })
  }

  function queueRelayVerification(id: string, nextOn: boolean, delayMs = 12000) {
    const label = relayCommandLabel(id, nextOn)
    if (!label) {
      return
    }
    const key = `relay:${id}`
    setCommandWarnings((current) => current.filter((w) => w.key !== key))
    pendingVerificationsRef.current.set(key, {
      key,
      label,
      checkAfterMs: Date.now() + delayMs,
      verify: (snap) => {
        const actualOn = snap.relays[id]?.on ?? false
        return {
          ok: actualOn === nextOn,
          actual: actualOn ? 'вкл' : 'выкл',
        }
      },
    })
  }

  function queueVoiceVerifications(actions: Array<Record<string, unknown>>) {
    for (const action of actions) {
      if (action.type !== 'control_breezer') {
        continue
      }
      const room = String(action.room ?? '')
      const prefixes =
        room === 'bedroom'
          ? ['asp100-bed']
          : room === 'kids'
            ? ['asp100-kids']
            : ['asp100-bed', 'asp100-kids']
      for (const prefix of prefixes) {
        if (action.on === false) {
          queueRelayVerification(prefix, false, 20000)
          continue
        }
        if (action.speed !== undefined && action.speed !== null) {
          queueSensorVerification(`${prefix}-speed`, String(action.speed), 20000)
        }
        if (typeof action.preset === 'string' && action.preset) {
          queueSensorVerification(`${prefix}-preset`, action.preset, 20000)
        }
        if (action.temperature !== undefined && action.temperature !== null) {
          queueSensorVerification(`${prefix}-setpoint`, String(action.temperature), 20000)
        }
        if (
          action.on === true &&
          (action.speed === undefined || action.speed === null) &&
          !action.preset
        ) {
          queueRelayVerification(prefix, true, 20000)
        }
      }
    }
  }

  function resetGuestDemo() {
    guestOverridesRef.current = createEmptyGuestOverrides()
    setGuestDemoDirty(false)
    setDismissedLeak(false)
    setDismissedGas(false)
    if (liveSnapshotRef.current) {
      setSnapshot(liveSnapshotRef.current)
    }
  }

  function toggleGuestAlarmDemo(kind: 'leak' | 'gas') {
    if (!isGuest) {
      return
    }
    if (kind === 'leak') {
      const nextOn = !leakMode
      if (nextOn) {
        setDismissedLeak(false)
      }
      applyGuestRelayState([
        { id: 'leakage-mode', next: nextOn },
        { id: 'water-valve', next: nextOn },
      ])
      void writeSensor('leak-bath', nextOn ? 'true' : 'false')
      return
    }
    const nextOn = !gasAlarm
    if (nextOn) {
      setDismissedGas(false)
    }
    void writeSensor('gas-threshold', nextOn ? '1' : '0')
  }

  function applyGuestRelayState(ids: Array<{ id: string; next: boolean }>) {
    setSnapshot((current) => {
      if (!current) {
        return current
      }
      const nextRelays = { ...current.relays }
      for (const item of ids) {
        const prev = nextRelays[item.id]
        const state = {
          id: item.id,
          topic: prev?.topic ?? '',
          value: HVAC_RELAY_IDS.has(item.id)
            ? heatingValue(item.next)
            : item.id === 'humidifier-power'
              ? item.next
                ? 'on'
                : 'off'
              : TRV_LOCK_IDS.has(item.id)
                ? item.next
                  ? 'LOCK'
                  : 'UNLOCK'
                : item.next
                  ? '1'
                  : '0',
          on: item.next,
        }
        nextRelays[item.id] = state
        guestOverridesRef.current.relays[item.id] = state
      }
      setGuestDemoDirty(hasGuestOverrides(guestOverridesRef.current))
      return { ...current, relays: nextRelays }
    })
  }

  async function toggleRelay(id: string, next: boolean) {
    if (isGuest) {
      setToast('')
      if (id === 'leakage-reset') {
        applyGuestRelayState([{ id: 'leakage-mode', next: false }])
        void writeSensor('leak-bath', 'false')
        return
      }
      if (id === 'pc-wake') {
        void writeSensor('pc-online', '1')
        return
      }
      if (id === 'kitchen-hood-off') {
        void writeSensor('kitchen-hood-online', '1')
        void writeSensor('kitchen-hood-status', 'ok')
        return
      }
      if (id === 'air-out') {
        applyGuestRelayState([
          { id: 'air-out', next },
          { id: 'bath-hood', next },
          ...(next
            ? [
                { id: 'asp100-bed', next: true },
                { id: 'asp100-kids', next: true },
              ]
            : []),
        ])
        void writeSensor('air-out-ends-at', next ? String(Date.now() + 5 * 60 * 1000) : '0')
        void writeSensor('asp100-bed-preset', next ? 'turbo' : 'manual')
        void writeSensor('asp100-kids-preset', next ? 'turbo' : 'manual')
        return
      }
      applyGuestRelayState([{ id, next }])
      return
    }
    setBusy((current) => ({ ...current, [id]: true }))
    setToast('')
    try {
      await setRelay(id, next)
      queueRelayVerification(id, next)
      setSnapshot((current) => {
        if (!current) {
          return current
        }
        const prev = current.relays[id]
        return {
          ...current,
          relays: {
            ...current.relays,
            [id]: {
              id,
              topic: prev?.topic ?? '',
              value: HVAC_RELAY_IDS.has(id)
                ? heatingValue(next)
                : id === 'humidifier-power'
                  ? next
                    ? 'on'
                    : 'off'
                  : TRV_LOCK_IDS.has(id)
                    ? next
                      ? 'LOCK'
                      : 'UNLOCK'
                    : next
                      ? '1'
                      : '0',
              on: next,
            },
          },
        }
      })
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Команда не ушла')
    } finally {
      setBusy((current) => ({ ...current, [id]: false }))
    }
  }

  async function applyLightScene(sceneId: string, nextOn: (id: string) => boolean) {
    if (isGuest) {
      setToast('')
      applyGuestRelayState(LIGHTS.map((light) => ({ id: light.id, next: nextOn(light.id) })))
      return
    }
    setBusy((current) => ({ ...current, [sceneId]: true }))
    setToast('')
    try {
      await Promise.all(LIGHTS.map((light) => setRelay(light.id, nextOn(light.id))))
      setSnapshot((current) => {
        if (!current) {
          return current
        }
        const relays = { ...current.relays }
        for (const light of LIGHTS) {
          const on = nextOn(light.id)
          const prev = relays[light.id]
          relays[light.id] = {
            id: light.id,
            topic: prev?.topic ?? '',
            value: on ? '1' : '0',
            on,
          }
        }
        return { ...current, relays }
      })
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Команда не ушла')
    } finally {
      setBusy((current) => ({ ...current, [sceneId]: false }))
    }
  }

  async function applyFloorModes(nextOn: boolean) {
    if (isGuest) {
      setToast('')
      applyGuestRelayState(FLOORS.map((floor) => ({ id: floor.id, next: nextOn })))
      return
    }
    setBusy((current) => ({ ...current, 'floor-all': true }))
    setToast('')
    try {
      await Promise.all(FLOORS.map((floor) => setRelay(floor.id, nextOn)))
      setSnapshot((current) => {
        if (!current) {
          return current
        }
        const relays = { ...current.relays }
        for (const floor of FLOORS) {
          const prev = relays[floor.id]
          relays[floor.id] = {
            id: floor.id,
            topic: prev?.topic ?? '',
            value: heatingValue(nextOn),
            on: nextOn,
          }
        }
        return { ...current, relays }
      })
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Команда не ушла')
    } finally {
      setBusy((current) => ({ ...current, 'floor-all': false }))
    }
  }

  async function writeSensor(id: string, value: string) {
    if (isGuest) {
      setToast('')
      setSnapshot((current) => {
        if (!current) {
          return current
        }
        const nextSensors = { ...current.sensors }
        const updateSensor = (sensorId: string, sensorVal: string, defaultUnit = '') => {
          const prev = nextSensors[sensorId]
          const nextState = {
            id: sensorId,
            topic: prev?.topic ?? '',
            value: sensorVal,
            unit: prev?.unit ?? defaultUnit,
          }
          nextSensors[sensorId] = nextState
          guestOverridesRef.current.sensors[sensorId] = nextState
        }
        updateSensor(id, value, id.endsWith('-setpoint') ? '°C' : id === 'humidifier-target' ? '%' : '')
        if (id === 'vacuum-command') {
          const mapped = value === 'start' ? 'cleaning' : value === 'pause' ? 'paused' : 'docked'
          updateSensor('vacuum-state', mapped)
        }
        let nextRelays = current.relays
        if (id === 'home-mode') {
          updateSensor(
            'security-state',
            value === 'away' ? 'armed_away' : value === 'leaving' ? 'arming' : 'disarmed',
          )
          if (value === 'night') {
            nextRelays = { ...current.relays }
            for (const floorId of ['floor-bath', 'floor-hall']) {
              const prevRelay = nextRelays[floorId]
              const updatedRelay = {
                id: floorId,
                topic: prevRelay?.topic ?? floorId,
                on: false,
                value: 'off',
              }
              nextRelays[floorId] = updatedRelay
              guestOverridesRef.current.relays[floorId] = updatedRelay
            }
          }
        }
        setGuestDemoDirty(hasGuestOverrides(guestOverridesRef.current))
        return { ...current, relays: nextRelays, sensors: nextSensors }
      })
      return
    }
    setBusy((current) => ({ ...current, [id]: true }))
    setToast('')
    try {
      await setSensorValue(id, value)
      queueSensorVerification(id, value)
      setSnapshot((current) => {
        if (!current) {
          return current
        }
        const prev = current.sensors[id]
        return {
          ...current,
          sensors: {
            ...current.sensors,
            [id]: {
              id,
              topic: prev?.topic ?? '',
              value,
              unit: prev?.unit ?? (id.endsWith('-setpoint') ? '°C' : id === 'humidifier-target' ? '%' : ''),
            },
          },
        }
      })
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Команда не ушла')
    } finally {
      setBusy((current) => ({ ...current, [id]: false }))
    }
  }

  async function toggleTrashFlag() {
    const nextNeeded = !trash?.needed
    setToast('')
    if (isGuest) {
      setTrash((current) => ({
        ...(current ?? createGuestTrash()),
        needed: nextNeeded,
        updatedBy: familyUsers.find((u) => u.id === selectedUserId)?.displayName ?? 'Гость',
        updatedAt: new Date().toISOString(),
      }))
      if (!nextNeeded) {
        setTrashDoorBannerOpen(false)
      }
      return
    }
    try {
      const updated = await setTrashNeeded(nextNeeded, '', selectedUserId)
      setTrash(updated)
      if (!nextNeeded) {
        setTrashDoorBannerOpen(false)
      }
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось обновить статус мусора')
    }
  }

  function handleTaskTopicsChanged(nextTopics: TaskTopic[]) {
    setTaskTopics(nextTopics)
    if (isGuest) {
      const byId = new Map(nextTopics.map((t) => [t.id, t.name]))
      setTasks((current) =>
        current.map((task) => {
          if (task.topicId == null) {
            return task
          }
          const matchedName = byId.get(task.topicId)
          if (matchedName === undefined) {
            return { ...task, topicId: null, topicName: null }
          }
          return matchedName === task.topicName ? task : { ...task, topicName: matchedName }
        }),
      )
    }
  }

  function handleRefreshTasks() {
    if (isGuest) {
      return
    }
    void fetchTasks()
      .then((next) => setTasks(next))
      .catch((err: unknown) => {
        if (err instanceof AuthRequiredError) {
          setUser(null)
        }
      })
  }

  async function handleCreateVacuumSchedule(input: CreateVacuumScheduleInput) {
    setToast('')
    if (isGuest) {
      const now = new Date()
      let kind = input.kind ?? 'recurring'
      let timeOfDay = input.timeOfDay ?? '11:00'
      let runDate = input.runDate ?? null
      let days = input.days ?? [1, 2, 3, 4, 5]
      if (input.delayMinutes) {
        const target = new Date(now.getTime() + input.delayMinutes * 60_000)
        kind = 'once'
        timeOfDay = `${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`
        runDate = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`
        days = []
      } else if (kind === 'once') {
        days = []
        if (!runDate) {
          runDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
        }
      }
      const created: VacuumSchedule = {
        id: Date.now(),
        enabled: true,
        kind,
        timeOfDay,
        days,
        runDate,
        label: input.label?.trim() ?? '',
        createdBy: 'Гость',
        source: 'demo',
        lastRunAt: null,
        lastRunStatus: '',
        lastRunDetail: '',
        createdAt: now.toISOString(),
      }
      setVacuumSchedules((current) => [created, ...current])
      return
    }
    try {
      await createVacuumSchedule({ ...input, createdByUserId: selectedUserId })
      const next = await fetchVacuumSchedules()
      setVacuumSchedules(next)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось сохранить таймер пылесоса')
      throw err
    }
  }

  async function handleToggleVacuumSchedule(schedule: VacuumSchedule) {
    setToast('')
    const nextEnabled = !schedule.enabled
    if (isGuest) {
      setVacuumSchedules((current) =>
        current.map((item) => (item.id === schedule.id ? { ...item, enabled: nextEnabled } : item)),
      )
      return
    }
    try {
      await toggleVacuumSchedule(schedule.id, nextEnabled)
      const next = await fetchVacuumSchedules()
      setVacuumSchedules(next)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось переключить таймер')
    }
  }

  async function handleDeleteVacuumSchedule(id: number) {
    setToast('')
    if (isGuest) {
      setVacuumSchedules((current) => current.filter((item) => item.id !== id))
      return
    }
    try {
      await deleteVacuumSchedule(id)
      const next = await fetchVacuumSchedules()
      setVacuumSchedules(next)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось удалить таймер')
    }
  }

  async function handleHomeToggleTask(task: HouseholdTask) {
    setToast('')
    const nextDone = !task.done
    if (isGuest) {
      const now = new Date().toISOString()
      setTasks((current) =>
        current.map((item) =>
          item.id === task.id ? { ...item, done: nextDone, doneAt: nextDone ? now : null } : item,
        ),
      )
      return
    }
    setTogglingHomeTaskId(task.id)
    try {
      await toggleTask(task.id, nextDone)
      const next = await fetchTasks()
      setTasks(next)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        setUser(null)
        return
      }
      setToast(err instanceof Error ? err.message : 'Не удалось обновить дело')
    } finally {
      setTogglingHomeTaskId(null)
    }
  }

  function startVoicePeakMeter(stream: MediaStream): () => number {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) {
        return () => 1
      }
      const ctx = new AudioCtx()
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      const buf = new Uint8Array(analyser.fftSize)
      let maxPeak = 0
      const sample = () => {
        analyser.getByteTimeDomainData(buf)
        for (let i = 0; i < buf.length; i += 1) {
          const amp = Math.abs(buf[i] - 128) / 128
          if (amp > maxPeak) {
            maxPeak = amp
          }
        }
      }
      const timer = window.setInterval(sample, 80)
      return () => {
        sample()
        window.clearInterval(timer)
        try {
          source.disconnect()
        } catch {
          // ignore
        }
        void ctx.close().catch(() => {})
        return maxPeak
      }
    } catch {
      return () => 1
    }
  }

  function cleanupVoiceStream() {
    if (voiceMeterStopRef.current) {
      voiceMeterStopRef.current()
      voiceMeterStopRef.current = null
    }
    if (wavRecorderRef.current) {
      wavRecorderRef.current.cancel()
      wavRecorderRef.current = null
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop()
      }
      mediaStreamRef.current = null
    }
    recorderRef.current = null
    audioChunksRef.current = []
  }

  function submitVoiceBlob(blob: Blob, ext: string) {
    if (blob.size === 0) {
      setVoicePhase('idle')
      return
    }
    const hint =
      page === 'shopping'
        ? 'shopping'
        : page === 'tasks'
          ? 'tasks'
          : page === 'notes'
            ? 'ideas'
            : 'general'
    voiceStartedAtRef.current = Date.now()
    setVoiceElapsedSec(0)
    setVoiceDurationSec(null)
    setVoicePhase('processing')
    void sendVoiceAudio(blob, `voice.${ext}`, hint, selectedUserId)
      .then(async (result) => {
        const clientSec = (Date.now() - voiceStartedAtRef.current) / 1000
        const totalSec =
          typeof result.timings?.totalMs === 'number' && result.timings.totalMs > 0
            ? result.timings.totalMs / 1000
            : clientSec
        setVoiceDurationSec(totalSec)
        setVoiceResult(result)
        if (Array.isArray(result.actions) && result.actions.length > 0) {
          queueVoiceVerifications(result.actions)
        }
        try {
          const [snap, shop, tsk, tr, vac] = await Promise.all([
            fetchSnapshot(),
            fetchShoppingOverview(),
            fetchTasks(),
            fetchTrashStatus(),
            fetchVacuumSchedules().catch(() => null),
          ])
          setSnapshot(snap)
          setShoppingOverview(shop)
          setTasks(tsk)
          setTrash(tr)
          if (vac !== null) {
            setVacuumSchedules(vac)
          }
        } catch {
          // Refresh will also happen on next poll
        }
      })
      .catch((err: unknown) => {
        if (err instanceof AuthRequiredError) {
          setUser(null)
          return
        }
        setToast(err instanceof Error ? err.message : 'Не удалось обработать голосовую команду')
      })
      .finally(() => {
        setVoicePhase('idle')
      })
  }

  function stopVoiceRecording(cancel = false) {
    voiceCancelledRef.current = cancel
    const wavRec = wavRecorderRef.current
    if (wavRec) {
      wavRecorderRef.current = null
      const peak = voiceMeterStopRef.current ? voiceMeterStopRef.current() : 1
      voiceMeterStopRef.current = null
      const blob = cancel ? new Blob([], { type: 'audio/wav' }) : wavRec.stop()
      if (cancel) {
        wavRec.cancel()
      }
      cleanupVoiceStream()
      if (cancel) {
        setVoicePhase('idle')
        return
      }
      if (peak < 0.008) {
        setVoicePhase('idle')
        setToast('Микрофон молчит — проверьте, включён ли он')
        return
      }
      submitVoiceBlob(blob, 'wav')
      return
    }
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      rec.stop()
    } else {
      cleanupVoiceStream()
      setVoicePhase('idle')
    }
  }

  async function toggleVoiceRecording() {
    if (isGuest) {
      setToast('Голосовое управление отключено в гостевом режиме')
      return
    }
    if (voicePhase === 'processing') {
      return
    }
    if (voicePhase === 'recording') {
      stopVoiceRecording(false)
      return
    }
    setToast('')
    setVoiceResult(null)
    setVoiceDurationSec(null)
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const isHttps =
        window.location.protocol === 'https:' ||
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1'
      setToast(
        isHttps
          ? 'Микрофон не поддерживается в этом браузере.'
          : 'Микрофон требует HTTPS — откройте пульт по защищённому адресу (https://...)',
      )
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      voiceMeterStopRef.current = startVoicePeakMeter(stream)
      voiceCancelledRef.current = false

      if (typeof MediaRecorder === 'undefined') {
        const wavRec = startWavRecorder(stream)
        if (!wavRec) {
          cleanupVoiceStream()
          setToast('Запись аудио не поддерживается в этом браузере.')
          return
        }
        wavRecorderRef.current = wavRec
        setVoicePhase('recording')
        return
      }

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4']
      const pickedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? ''
      const recorder = pickedMime ? new MediaRecorder(stream, { mimeType: pickedMime }) : new MediaRecorder(stream)
      recorderRef.current = recorder
      audioChunksRef.current = []

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data)
        }
      }
      recorder.onstop = () => {
        const cancelled = voiceCancelledRef.current
        const peak = voiceMeterStopRef.current ? voiceMeterStopRef.current() : 1
        voiceMeterStopRef.current = null
        const mime = recorder.mimeType || pickedMime || 'audio/webm'
        const blob = new Blob(audioChunksRef.current, { type: mime })
        cleanupVoiceStream()
        if (cancelled || blob.size === 0) {
          setVoicePhase('idle')
          return
        }
        if (peak < 0.008) {
          setVoicePhase('idle')
          setToast('Микрофон молчит — проверьте, включён ли он')
          return
        }
        const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'
        submitVoiceBlob(blob, ext)
      }

      recorder.start()
      setVoicePhase('recording')
    } catch {
      cleanupVoiceStream()
      setVoicePhase('idle')
      setToast('Нет доступа к микрофону. Разрешите доступ в настройках браузера (и используйте HTTPS).')
    }
  }

  async function handleLogout() {
    await logout()
    guestOverridesRef.current = createEmptyGuestOverrides()
    liveSnapshotRef.current = null
    setGuestDemoDirty(false)
    setUser(null)
    setSnapshot(null)
    setCycleState(null)
    setCycleModalOpen(false)
  }

  if (user === undefined) {
    return (
      <div className="shell">
        <div className="glow" aria-hidden="true" />
        <div className="grain" aria-hidden="true" />
        <main className="content">
          <p className="login-wait">Загрузка…</p>
        </main>
      </div>
    )
  }

  if (user === null) {
    return (
      <div className="shell">
        <div className="glow" aria-hidden="true" />
        <div className="grain" aria-hidden="true" />
        <LoginScreen
          onReady={(next) => {
            setToast('')
            setApiOk(true)
            setUser(next)
          }}
        />
      </div>
    )
  }

  return (
    <div className={homeAlert ? `shell alert-${homeAlert}` : 'shell'}>
      <div className="glow" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />

      <aside className="sidebar">
        <nav className="sidebar-nav" aria-label="Разделы">
          <button
            type="button"
            className={page === 'home' ? 'nav-icon is-active' : 'nav-icon'}
            aria-label="Дом"
            aria-current={page === 'home' ? 'page' : undefined}
            onClick={() => setPage('home')}
          >
            <IconHome className="nav-glyph" />
          </button>
          <button
            type="button"
            className={page === 'shopping' ? 'nav-icon is-active' : 'nav-icon'}
            aria-label="Покупки"
            aria-current={page === 'shopping' ? 'page' : undefined}
            onClick={() => setPage('shopping')}
          >
            <IconCart className="nav-glyph" />
            {(() => {
              const totalRemaining = shoppingOverview
                ? (shoppingOverview.groceries?.list.remainingCount ?? 0) +
                  (shoppingOverview.clothes?.list.remainingCount ?? 0)
                : 0
              return totalRemaining > 0 ? <span className="nav-badge">{totalRemaining}</span> : null
            })()}
          </button>
          <button
            type="button"
            className={page === 'tasks' ? 'nav-icon is-active' : 'nav-icon'}
            aria-label="Дела"
            aria-current={page === 'tasks' ? 'page' : undefined}
            onClick={() => setPage('tasks')}
          >
            <IconCheck className="nav-glyph" />
            {(() => {
              const openCount = tasks.filter((t) => !t.done).length
              return openCount > 0 ? <span className="nav-badge">{openCount}</span> : null
            })()}
          </button>
          <button
            type="button"
            className={page === 'notes' ? 'nav-icon is-active' : 'nav-icon'}
            aria-label="Идеи и заметки"
            aria-current={page === 'notes' ? 'page' : undefined}
            onClick={() => setPage('notes')}
          >
            <IconNote className="nav-glyph" />
          </button>
          <button
            type="button"
            className={
              voicePhase === 'recording'
                ? 'nav-icon nav-mic is-recording'
                : voicePhase === 'processing'
                  ? 'nav-icon nav-mic is-processing'
                  : 'nav-icon nav-mic'
            }
            aria-label={voicePhase === 'recording' ? 'Остановить запись и отправить' : 'Голосовой ввод'}
            title={voicePhase === 'recording' ? 'Нажмите, чтобы отправить' : 'Голосовой ввод'}
            disabled={voicePhase === 'processing'}
            onClick={() => void toggleVoiceRecording()}
          >
            <IconMic className="nav-glyph" />
          </button>
          <button
            type="button"
            className={page === 'system' ? 'nav-icon is-active' : 'nav-icon'}
            aria-label="Система"
            aria-current={page === 'system' ? 'page' : undefined}
            onClick={() => setPage('system')}
          >
            <IconGear className="nav-glyph" />
          </button>
        </nav>
        <button
          type="button"
          className="nav-icon nav-refresh"
          aria-label="Обновить страницу"
          title="Обновить страницу"
          onClick={() => window.location.reload()}
        >
          <IconRefresh className="nav-glyph" />
        </button>
        <button
          type="button"
          className="nav-icon nav-logout"
          aria-label="Выйти"
          title={`Выйти (${user.login})`}
          onClick={() => void handleLogout()}
        >
          <IconLogout className="nav-glyph" />
        </button>
      </aside>

      <main className="content">
        {isGuest ? (
          <div className="guest-banner" role="status">
            <div className="guest-banner-copy">
              <span className="guest-banner-badge">Гостевой режим</span>
              <span>
                Показания дома реальные, нажатия имитируются только у вас в браузере · списки и заметки — демо
              </span>
            </div>
            <div className="guest-banner-actions">
              <button
                type="button"
                className={leakMode ? 'guest-banner-reset is-alarm' : 'guest-banner-reset'}
                onClick={() => toggleGuestAlarmDemo('leak')}
              >
                {leakMode ? 'Выкл протечку' : 'Тест протечки'}
              </button>
              <button
                type="button"
                className={gasAlarm ? 'guest-banner-reset is-alarm' : 'guest-banner-reset'}
                onClick={() => toggleGuestAlarmDemo('gas')}
              >
                {gasAlarm ? 'Выкл газ' : 'Тест газа'}
              </button>
              {guestDemoDirty ? (
                <button type="button" className="guest-banner-reset" onClick={resetGuestDemo}>
                  Сбросить клики
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        {page === 'home' ? (
          <HomePage
            snapshot={snapshot}
            tasks={tasks}
            togglingTaskId={togglingHomeTaskId}
            onToggleTask={(task) => void handleHomeToggleTask(task)}
            onOpenTasks={(nextTab) => {
              setTasksTab(nextTab)
              setPage('tasks')
            }}
            trashNeeded={Boolean(trash?.needed)}
            onTrashToggle={() => void toggleTrashFlag()}
            cycleState={!isGuest ? cycleState : null}
            onOpenCycle={() => setCycleModalOpen(true)}
            busy={busy}
            apiOk={apiOk}
            onToggle={toggleRelay}
            onAllOff={() => void applyLightScene('all-off', () => false)}
            onFloorsAll={(on) => void applyFloorModes(on)}
            onSetSensor={(id, value) => void writeSensor(id, value)}
            humidifierRoom={humidifierRoom}
            vacuumSchedules={vacuumSchedules}
            onCreateVacuumSchedule={handleCreateVacuumSchedule}
            onToggleVacuumSchedule={handleToggleVacuumSchedule}
            onDeleteVacuumSchedule={handleDeleteVacuumSchedule}
          />
        ) : page === 'shopping' ? (
          <ShoppingPage
            overview={shoppingOverview}
            users={familyUsers}
            selectedUserId={selectedUserId}
            isGuest={isGuest}
            onSelectUser={handleSelectFamilyUser}
            onOverviewChanged={setShoppingOverview}
            onAuthExpired={() => setUser(null)}
            onError={setToast}
          />
        ) : page === 'tasks' ? (
          <TasksPage
            tasks={tasks}
            topics={taskTopics}
            users={familyUsers}
            selectedUserId={selectedUserId}
            isGuest={isGuest}
            tab={tasksTab}
            onTabChange={setTasksTab}
            onOpenTopicsSettings={() => {
              setSystemTab('settings')
              setPage('system')
            }}
            onSelectUser={handleSelectFamilyUser}
            onTasksChanged={setTasks}
            onAuthExpired={() => setUser(null)}
            onError={setToast}
          />
        ) : page === 'notes' ? (
          <NotesPage
            users={familyUsers}
            selectedUserId={selectedUserId}
            isGuest={isGuest}
            onSelectUser={handleSelectFamilyUser}
            onAuthExpired={() => setUser(null)}
            onError={setToast}
          />
        ) : (
          <SystemPage
            tab={systemTab}
            onTab={setSystemTab}
            snapshot={snapshot}
            busy={busy}
            onToggle={toggleRelay}
            humidifierRoom={humidifierRoom}
            onChangeHumidifierRoom={handleChangeHumidifierRoom}
            cycleState={!isGuest ? cycleState : null}
            cycleBusy={cycleBusy}
            onToggleCycleVisible={(next) => void handleUpdateCycleSettings({ indicatorVisible: next })}
            onOpenCycleModal={() => setCycleModalOpen(true)}
            taskTopics={taskTopics}
            isGuest={isGuest}
            onTaskTopicsChanged={handleTaskTopicsChanged}
            onTasksRefresh={handleRefreshTasks}
            onAuthExpired={() => setUser(null)}
            onError={setToast}
          />
        )}
        {voicePhase !== 'idle' || voiceResult ? (
          <div className="voice-bar" role="status">
            {voicePhase === 'recording' ? (
              <>
                <span className="voice-pulse" aria-hidden="true" />
                <span className="voice-copy">Идёт запись… говорите команду</span>
                <button
                  type="button"
                  className="companion-pill is-accent"
                  onClick={() => stopVoiceRecording(false)}
                >
                  Отправить
                </button>
                <button
                  type="button"
                  className="companion-pill"
                  onClick={() => stopVoiceRecording(true)}
                >
                  Отмена
                </button>
              </>
            ) : voicePhase === 'processing' ? (
              <>
                <span className="voice-copy">🎙 Распознаю и выполняю команду…</span>
                <span className="voice-timer">{voiceElapsedSec.toFixed(1)} с</span>
              </>
            ) : voiceResult ? (
              <>
                <div className="voice-copy">
                  <div className="voice-head-row">
                    <strong>🎙 «{voiceResult.transcript}»</strong>
                    {voiceDurationSec !== null ? (
                      <span className="voice-timer" title="Общее время обработки">
                        {voiceDurationSec.toFixed(1)} с
                      </span>
                    ) : null}
                  </div>
                  <div className="voice-summary">
                    {voiceResult.summary.length > 0
                      ? voiceResult.summary.join(' · ')
                      : voiceResult.message || 'Команда не распознана'}
                    {voiceResult.timings &&
                    typeof voiceResult.timings.sttMs === 'number' &&
                    typeof voiceResult.timings.llmMs === 'number' ? (
                      <span className="voice-breakdown">
                        {' '}
                        (голос {(voiceResult.timings.sttMs / 1000).toFixed(1)} с · ИИ{' '}
                        {(voiceResult.timings.llmMs / 1000).toFixed(1)} с)
                      </span>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  className="lights-sheet-close"
                  aria-label="Скрыть"
                  onClick={() => {
                    setVoiceResult(null)
                    setVoiceDurationSec(null)
                  }}
                >
                  <IconClose />
                </button>
              </>
            ) : null}
          </div>
        ) : null}
        {commandWarnings.length > 0 ? (
          <div className="command-warning" role="alert">
            <div className="command-warning-copy">
              {commandWarnings.map((item) => (
                <div key={item.key}>⚠️ {item.text}</div>
              ))}
            </div>
            <button
              type="button"
              className="lights-sheet-close"
              aria-label="Скрыть предупреждение"
              onClick={() => setCommandWarnings([])}
            >
              <IconClose />
            </button>
          </div>
        ) : null}
        {toast ? (
          <p className="toast" role="status">
            {toast}
          </p>
        ) : null}
      </main>

      {!isGuest && cycleModalOpen && cycleState ? (
        <CycleTrackerModal
          state={cycleState}
          busy={cycleBusy}
          onAddEntry={handleAddCycleEntry}
          onDeleteEntry={handleDeleteCycleEntry}
          onUpdateSettings={handleUpdateCycleSettings}
          onClose={() => setCycleModalOpen(false)}
        />
      ) : null}

      {trashDoorBannerOpen && trash?.needed ? (
        <TrashDoorAlertModal
          trash={trash}
          onMarkDone={() => {
            setTrashDoorBannerOpen(false)
            void setTrashNeeded(false, '', selectedUserId)
              .then((updated) => setTrash(updated))
              .catch((err: unknown) => {
                if (err instanceof AuthRequiredError) {
                  setUser(null)
                  return
                }
                setToast(err instanceof Error ? err.message : 'Не удалось сбросить статус мусора')
              })
          }}
          onDismiss={() => setTrashDoorBannerOpen(false)}
        />
      ) : null}

      {showLeakAlert || showGasAlert ? (
        <div className="modal-scrim" role="presentation">
          <div className="modal modal-alarm" role="dialog" aria-modal="true" aria-labelledby="alert-title">
            <h2 id="alert-title">
              {showGasAlert && showLeakAlert
                ? 'ВНИМАНИЕ: ГАЗ И ПРОТЕЧКА'
                : showGasAlert
                  ? 'ВНИМАНИЕ ГАЗ'
                  : 'ВНИМАНИЕ ПРОТЕЧКА'}
            </h2>
            <button
              type="button"
              className="modal-ok"
              onClick={() => {
                if (showLeakAlert) {
                  setDismissedLeak(true)
                }
                if (showGasAlert) {
                  setDismissedGas(true)
                }
              }}
            >
              Понятно
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function LoginScreen({ onReady }: { onReady: (user: AuthUser) => void }) {
  const [loginName, setLoginName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const user = await login(loginName, password)
      onReady(user)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось войти')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="content">
      <form className="login-card" onSubmit={(event) => void submit(event)}>
        <p className="eyebrow">SabLab Remote</p>
        <h1>Вход в дом</h1>
        <label>
          Логин
          <input
            autoComplete="username"
            value={loginName}
            onChange={(event) => setLoginName(event.target.value)}
            required
            minLength={2}
          />
        </label>
        <label>
          Пароль
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {error ? (
          <p className="login-error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" className="login-submit" disabled={busy}>
          {busy ? 'Входим…' : 'Войти'}
        </button>
      </form>
    </main>
  )
}

function HomePage({
  snapshot,
  tasks,
  togglingTaskId,
  onToggleTask,
  onOpenTasks,
  trashNeeded,
  onTrashToggle,
  cycleState,
  onOpenCycle,
  busy,
  apiOk,
  onToggle,
  onAllOff,
  onFloorsAll,
  onSetSensor,
  humidifierRoom,
  vacuumSchedules,
  onCreateVacuumSchedule,
  onToggleVacuumSchedule,
  onDeleteVacuumSchedule,
}: {
  snapshot: Snapshot | null
  tasks: HouseholdTask[]
  togglingTaskId: number | null
  onToggleTask: (task: HouseholdTask) => void
  onOpenTasks: (tab: 'tasks' | 'calendar') => void
  trashNeeded: boolean
  onTrashToggle: () => void
  cycleState: CycleState | null
  onOpenCycle: () => void
  busy: Record<string, boolean>
  apiOk: boolean
  onToggle: (id: string, next: boolean) => void
  onAllOff: () => void
  onFloorsAll: (on: boolean) => void
  onSetSensor: (id: string, value: string) => void
  humidifierRoom: HumidifierRoom
  vacuumSchedules: VacuumSchedule[]
  onCreateVacuumSchedule: (input: CreateVacuumScheduleInput) => Promise<void>
  onToggleVacuumSchedule: (schedule: VacuumSchedule) => Promise<void>
  onDeleteVacuumSchedule: (id: number) => Promise<void>
}) {
  const clock = useClock()
  const [lightsOpen, setLightsOpen] = useState(false)
  const [scenesOpen, setScenesOpen] = useState(false)
  const [openBreezerId, setOpenBreezerId] = useState<(typeof BREEZERS)[number]['id'] | null>(null)
  const [openTrvId, setOpenTrvId] = useState<(typeof TRVS)[number]['id'] | null>(null)
  const [openRoomParams, setOpenRoomParams] = useState<'bed' | 'liv' | null>(null)
  const [openDevice, setOpenDevice] = useState<'vacuum' | 'floors' | 'humidifier' | 'pc' | null>(null)
  const activeBreezer = BREEZERS.find((b) => b.id === openBreezerId) ?? null
  const activeTrv = TRVS.find((t) => t.id === openTrvId) ?? null
  const lightsRef = useRef<HTMLDivElement>(null)
  const leakMode = snapshot?.relays['leakage-mode']?.on ?? false
  const gasAlarm = isActive(snapshot?.sensors['gas-threshold']?.value)
  const gasFault = isActive(snapshot?.sensors['gas-fault']?.value)
  const onBattery = isActive(snapshot?.sensors['power-on-battery']?.value)
  const valveOn = snapshot?.relays['water-valve']?.on ?? false
  const rawHomeMode = (snapshot?.sensors['home-mode']?.value ?? '').trim().toLowerCase()
  const homeMode: 'home' | 'night' | 'leaving' | 'away' =
    rawHomeMode === 'away' || rawHomeMode === 'leaving' || rawHomeMode === 'night'
      ? rawHomeMode
      : 'home'
  const securityState = (snapshot?.sensors['security-state']?.value ?? '').trim().toLowerCase()
  const homeModeBusy = Boolean(busy['home-mode'])
  const newYearOn = snapshot?.relays['new-year']?.on ?? false
  const airOutOn = snapshot?.relays['air-out']?.on ?? false
  const airOutEndsAt = Number(snapshot?.sensors['air-out-ends-at']?.value ?? 0)
  const airOutCountdown = airOutOn ? formatCountdown(airOutEndsAt, clock.nowMs) : ''
  const anySceneOn = airOutOn || newYearOn
  const scenesSummary = [
    airOutOn ? (airOutCountdown ? `Проветрить (${airOutCountdown})` : 'Проветрить') : '',
    newYearOn ? 'С наступающим' : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const sceneBusy = Boolean(busy['all-off'])
  const lightsOnCount = LIGHTS.filter((light) => snapshot?.relays[light.id]?.on).length
  const anyLightOn = lightsOnCount > 0
  const vacuumState = snapshot?.sensors['vacuum-state']?.value
  const vacuumBattery = snapshot?.sensors['vacuum-battery']
  const vacuumActive = vacuumIsActive(vacuumState)
  const activeVacuumTimers = vacuumSchedules.filter((s) => s.enabled)
  const vacuumTimerBadge =
    activeVacuumTimers.length === 1
      ? `⏰ ${activeVacuumTimers[0].timeOfDay}`
      : activeVacuumTimers.length > 1
        ? `⏰ ${activeVacuumTimers[0].timeOfDay} (+${activeVacuumTimers.length - 1})`
        : ''
  const vacuumSub = [
    formatVacuumState(vacuumState),
    vacuumBattery?.value ? formatValue(vacuumBattery) : '',
    vacuumTimerBadge,
  ]
    .filter(Boolean)
    .join(' · ')
  const pcOnlineRaw = (snapshot?.sensors['pc-online']?.value ?? '').trim()
  const pcKnown = pcOnlineRaw !== ''
  const pcOnline = pcKnown && isActive(pcOnlineRaw)
  const pcSub = pcOnline ? 'В сети' : pcKnown ? 'Выключен · Wake-on-LAN' : 'Wake-on-LAN'
  const hoodOn = snapshot?.relays['bath-hood']?.on ?? false
  const kitchenHoodOnlineRaw = (snapshot?.sensors['kitchen-hood-online']?.value ?? '').trim()
  const kitchenHoodOffline = kitchenHoodOnlineRaw === '0'
  const kitchenHoodOnline = kitchenHoodOnlineRaw === '1'
  const kitchenHoodStatus = (snapshot?.sensors['kitchen-hood-status']?.value ?? '').trim().toLowerCase()
  const kitchenHoodCycling =
    Boolean(snapshot?.relays['kitchen-hood-off']?.on) || kitchenHoodStatus === 'cycling'
  const kitchenHoodSub = kitchenHoodCycling
    ? 'Выключаем (5 с)…'
    : kitchenHoodOffline
      ? 'Нет связи (Wi-Fi)'
      : kitchenHoodOnline
        ? 'В сети · выкл'
        : 'Выкл (сброс 5 с)'
  const humidifierOn = snapshot?.relays['humidifier-power']?.on ?? false
  const humidifierOffline = snapshot?.sensors['humidifier-online']?.value?.trim() === '0'
  const humidifierHum = snapshot?.sensors['humidifier-humidity']
  const humidifierWater = snapshot?.sensors['humidifier-water']
  const humidifierFan = (snapshot?.sensors['humidifier-fan']?.value ?? '').trim()
  const humidifierWaterRaw = (humidifierWater?.value ?? '').trim()
  const humidifierWaterNum = Number(humidifierWaterRaw)
  const humidifierLowWater =
    !humidifierOffline && humidifierWaterRaw !== '' && Number.isFinite(humidifierWaterNum) && humidifierWaterNum < 15
  const humidifierSub = humidifierOffline
    ? 'Нет связи (HA)'
    : humidifierLowWater
      ? `Мало воды (${Math.round(humidifierWaterNum)}%) · пополнить`
      : !humidifierOn
        ? ['Выключен', humidifierWaterRaw ? `вода ${formatValue(humidifierWater)}` : '']
            .filter(Boolean)
            .join(' · ')
        : [
            humidifierHum?.value ? formatValue(humidifierHum) : '',
            humidifierWaterRaw ? `вода ${formatValue(humidifierWater)}` : '',
            humidifierFan ? formatHumidifierFan(humidifierFan) : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Включён'
  const humidifierAction = {
    title: 'Увлажнитель',
    subtitle: humidifierSub,
    state: (humidifierOffline
      ? 'offline'
      : humidifierLowWater
        ? 'warn'
        : humidifierOn
          ? 'on'
          : 'off') as 'off' | 'on' | 'warn' | 'offline',
    onClick: () => setOpenDevice('humidifier'),
  }
  const floorsHeatingCount = FLOORS.filter((floor) => snapshot?.relays[floor.id]?.on).length
  const floorsAnyOn = floorsHeatingCount > 0
  const air = houseAir(snapshot)
  const safetyAlarm = leakMode || gasAlarm || gasFault
  const offlineBreezers = [
    snapshot?.sensors['asp100-kids-online']?.value?.trim() === '0' ? 'Детская' : '',
    snapshot?.sensors['asp100-bed-online']?.value?.trim() === '0' ? 'Спальня' : '',
  ].filter(Boolean)

  useEffect(() => {
    if (!lightsOpen && !scenesOpen && !openBreezerId && !openTrvId && !openRoomParams && !openDevice) {
      return
    }
    const shell = document.querySelector('.shell')
    const previousBody = document.body.style.overflow
    const previousShell = shell instanceof HTMLElement ? shell.style.overflow : ''
    document.body.style.overflow = 'hidden'
    if (shell instanceof HTMLElement) {
      shell.style.overflow = 'hidden'
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setLightsOpen(false)
        setScenesOpen(false)
        setOpenBreezerId(null)
        setOpenTrvId(null)
        setOpenRoomParams(null)
        setOpenDevice(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previousBody
      if (shell instanceof HTMLElement) {
        shell.style.overflow = previousShell
      }
      document.removeEventListener('keydown', onKey)
    }
  }, [lightsOpen, scenesOpen, openBreezerId, openTrvId, openRoomParams, openDevice])

  return (
    <div className="page">
      <header className="page-head home-page-head">
        <p className="eyebrow">SabLab Remote</p>
        <TrashChipButton
          className="mobile-trash-btn"
          trashNeeded={trashNeeded}
          onTrashToggle={onTrashToggle}
        />
        <section className="status-strip desktop-status" aria-label="Состояние дома">
          <time className="status-clock" dateTime={clock.iso}>
            <span className="clock-date">{clock.date}</span>
            <span className="clock-time">{clock.time}</span>
          </time>
          <StatusChips
            apiOk={apiOk}
            leakMode={leakMode}
            gasAlarm={gasAlarm}
            gasFault={gasFault}
            onBattery={onBattery}
            batteryLabel={formatValue(snapshot?.sensors['battery-pct'])}
            airLevel={air.level}
            showAir={false}
            trashNeeded={trashNeeded}
            onTrashToggle={onTrashToggle}
            offlineBreezers={offlineBreezers}
            homeMode={homeMode}
            securityState={securityState}
          />
        </section>
      </header>

      {safetyAlarm ? (
        <section className="block leak-block is-alarm" aria-label="Безопасность">
          <h2>Безопасность</h2>
          <div className="safety-actions">
            <p className="safety-line">
              {leakMode ? 'Режим протечки включён.' : null}
              {gasAlarm ? ' Превышен порог газа.' : null}
              {gasFault && !gasAlarm ? ' Неисправность датчика газа.' : null}
            </p>
            {leakMode ? (
              <div className="scene-row">
                <button
                  type="button"
                  className={valveOn ? 'scene-btn is-on' : 'scene-btn scene-danger'}
                  disabled={Boolean(busy['water-valve'])}
                  onClick={() => onToggle('water-valve', !valveOn)}
                >
                  <span className={valveOn ? 'tile-icon is-on' : 'tile-icon'}>
                    <IconValve />
                  </span>
                  Кран воды: {valveOn ? 'закрыт' : 'открыт'}
                </button>
                <button
                  type="button"
                  className="scene-btn"
                  disabled={Boolean(busy['leakage-reset'])}
                  onClick={() => onToggle('leakage-reset', true)}
                >
                  <span className="tile-icon">
                    <IconDrop />
                  </span>
                  Сброс протечки
                </button>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="safety-bar" aria-label="Погода и безопасность">
        <StreetClimateStrip
          snapshot={snapshot}
          beforeWeatherSlot={
            cycleState && cycleState.indicatorVisible ? (
              <CycleIndicatorDot
                className="weather-cycle-dot"
                state={cycleState}
                onClick={onOpenCycle}
              />
            ) : null
          }
          leftSlot={
            !safetyAlarm || air.level !== 'ok' ? (
              <span className="safety-bar-left-items">
                {!safetyAlarm ? <span className="safety-bar-value">Сухо · Газ в норме</span> : null}
                {air.level !== 'ok' ? (
                  <span
                    className={
                      air.level === 'alarm'
                        ? 'status-chip safety-bar-air is-air-alarm'
                        : 'status-chip safety-bar-air is-air-warn'
                    }
                  >
                    Требуется проветривание
                  </span>
                ) : null}
              </span>
            ) : null
          }
        />
      </section>

      <div className="home-layout">
        <div className="home-top-main">
          <section className="block">
            <h2>Статус дома</h2>
            <div className="home-top-row home-status-row">
          <button
            type="button"
            className={
              homeMode === 'away' || homeMode === 'leaving'
                ? 'scene-btn is-card is-on'
                : 'scene-btn is-card'
            }
            disabled={homeModeBusy}
            aria-pressed={homeMode === 'away' || homeMode === 'leaving'}
            onClick={() =>
              onSetSensor('home-mode', homeMode === 'away' || homeMode === 'leaving' ? 'home' : 'leaving')
            }
          >
            <span
              className={
                homeMode === 'away' || homeMode === 'leaving'
                  ? 'tile-icon is-on'
                  : 'tile-icon'
              }
            >
              {homeMode === 'away' || homeMode === 'leaving' ? <IconLogout /> : <IconHome />}
            </span>
            <span className="scene-btn-copy">
              <strong>
                {homeMode === 'leaving'
                  ? 'Ухожу (20 с)…'
                  : homeMode === 'away'
                    ? 'Away · Охрана'
                    : 'Дома (Home)'}
              </strong>
              <span className="scene-btn-sub">
                {homeMode === 'leaving'
                  ? 'Нажать — отменить (Home)'
                  : homeMode === 'away'
                    ? 'Нажать — снять охрану'
                    : 'Нажать — Away (20 с)'}
              </span>
            </span>
          </button>
          <button
            type="button"
            className={homeMode === 'night' ? 'scene-btn is-card is-on' : 'scene-btn is-card'}
            disabled={homeModeBusy}
            aria-pressed={homeMode === 'night'}
            onClick={() =>
              onSetSensor('home-mode', homeMode === 'night' ? 'home' : 'night')
            }
          >
            <span className={homeMode === 'night' ? 'tile-icon is-on' : 'tile-icon'}>
              <IconMoon />
            </span>
            <span className="scene-btn-copy">
              <strong>{homeMode === 'night' ? 'Ночь · Вкл' : 'Ночь'}</strong>
              <span className="scene-btn-sub">
                {homeMode === 'night'
                  ? 'Полы выкл · нажать — Home'
                  : '00:00–06:30 · полы выкл'}
              </span>
            </span>
          </button>
          <button
            type="button"
            className={anySceneOn ? 'scene-btn is-card is-on scene-card-span' : 'scene-btn is-card scene-card-span'}
            aria-expanded={scenesOpen}
            onClick={() => setScenesOpen(true)}
          >
            <span className={anySceneOn ? 'tile-icon is-on' : 'tile-icon'}>
              <IconSparkles />
            </span>
            <span className="scene-btn-copy">
              <strong>Сценарии</strong>
              <span className="scene-btn-sub">
                {scenesSummary ? `Активно: ${scenesSummary}` : 'Проветрить · С наступающим'}
              </span>
            </span>
            <span className="climate-breezer-arrow" aria-hidden="true">
              ›
            </span>
          </button>
        </div>
      </section>

      <section className="block">
        <h2>Комнаты</h2>
        <div className="lights-panel">
          <div className="rooms-strip home-top-row">
            <article className={anyLightOn ? 'tile room-card light-master is-on' : 'tile room-card light-master'}>
              <button
                type="button"
                className="light-master-main"
                aria-expanded={lightsOpen}
                onClick={() => setLightsOpen(true)}
              >
                <span className={anyLightOn ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconBulb />
                </span>
                <span className="light-master-copy">
                  <h3>Свет</h3>
                  <span className="scene-btn-sub">
                    {anyLightOn ? `Включено: ${lightsOnCount}` : 'Весь свет выключен'}
                  </span>
                </span>
              </button>
              <button type="button" className="light-all-off" disabled={sceneBusy} onClick={() => onAllOff()}>
                Выкл все
              </button>
            </article>
            <div className="rooms-side-stack">
              <button
                type="button"
                className={
                  vacuumActive
                    ? 'tile room-card rooms-side-tile is-on'
                    : 'tile room-card rooms-side-tile'
                }
                aria-expanded={openDevice === 'vacuum'}
                onClick={() => setOpenDevice('vacuum')}
              >
                <span className={vacuumActive ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconVacuum />
                </span>
                <span className="light-master-copy">
                  <h3>Пылесос</h3>
                  <span className="scene-btn-sub">{vacuumSub}</span>
                </span>
                <span className="climate-breezer-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
              <button
                type="button"
                className={
                  pcOnline
                    ? 'tile room-card rooms-side-tile is-on'
                    : 'tile room-card rooms-side-tile'
                }
                aria-expanded={openDevice === 'pc'}
                onClick={() => setOpenDevice('pc')}
              >
                <span className={pcOnline ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconDesktop />
                </span>
                <span className="light-master-copy">
                  <h3>Домашний ПК</h3>
                  <span className="scene-btn-sub">{pcSub}</span>
                </span>
                <span className="climate-breezer-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
            </div>
          </div>
        </div>
        {lightsOpen ? (
          <div
            className="lights-overlay"
            role="presentation"
            onClick={() => setLightsOpen(false)}
          >
            <div
              ref={lightsRef}
              className={anyLightOn ? 'lights-sheet is-on' : 'lights-sheet'}
              role="dialog"
              aria-modal="true"
              aria-label="Свет"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="lights-sheet-head">
                <span className={anyLightOn ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconBulb />
                </span>
                <h3>Свет</h3>
                <button
                  type="button"
                  className="lights-sheet-close"
                  aria-label="Закрыть"
                  onClick={() => setLightsOpen(false)}
                >
                  <IconClose />
                </button>
              </div>
              <div className="rooms-grid lights-rooms-grid">
                {ROOMS.map((room) => {
                  const isSingle = room.lights.length === 1
                  return (
                    <article
                      key={room.id}
                      className={isSingle ? 'tile room-card room-card-single' : 'tile room-card room-card-wide'}
                    >
                      <h3>{room.title}</h3>
                      <div className={isSingle ? 'room-lights is-single' : 'room-lights'}>
                        {room.lights.map((light) => {
                          const on = snapshot?.relays[light.id]?.on ?? false
                          return (
                            <button
                              key={light.id}
                              type="button"
                              className={on ? 'light-chip is-on' : 'light-chip'}
                              disabled={Boolean(busy[light.id] || sceneBusy)}
                              aria-pressed={on}
                              onClick={() => onToggle(light.id, !on)}
                            >
                              <span className={on ? 'tile-icon is-on' : 'tile-icon'}>
                                <IconBulb />
                              </span>
                              <span className="light-chip-copy">
                                <span className="tile-label">{light.label}</span>
                              </span>
                            </button>
                          )
                        })}
                      </div>
                    </article>
                  )
                })}
              </div>
              <div className="lights-sheet-foot">
                <button type="button" className="light-all-off" disabled={sceneBusy} onClick={() => onAllOff()}>
                  Выкл все
                </button>
              </div>
            </div>
          </div>
        ) : null}
        {openDevice ? (
          <div
            className="modal-scrim"
            role="presentation"
            onClick={() => setOpenDevice(null)}
          >
            <div
              className={
                openDevice === 'floors' || openDevice === 'vacuum'
                  ? 'device-modal device-modal-wide'
                  : 'device-modal'
              }
              role="dialog"
              aria-modal="true"
              aria-label={
                openDevice === 'vacuum'
                  ? 'Пылесос'
                  : openDevice === 'pc'
                    ? 'Домашний ПК'
                    : openDevice === 'humidifier'
                      ? 'Увлажнитель'
                      : 'Тёплые полы'
              }
              onClick={(event) => event.stopPropagation()}
            >
              {openDevice === 'vacuum' ? (
                <VacuumCard
                  snapshot={snapshot}
                  busy={busy}
                  onSetSensor={onSetSensor}
                  schedules={vacuumSchedules}
                  onCreateSchedule={onCreateVacuumSchedule}
                  onToggleSchedule={onToggleVacuumSchedule}
                  onDeleteSchedule={onDeleteVacuumSchedule}
                  onClose={() => setOpenDevice(null)}
                />
              ) : openDevice === 'pc' ? (
                <PcWolCard
                  snapshot={snapshot}
                  busy={Boolean(busy['pc-wake'])}
                  onWake={() => onToggle('pc-wake', true)}
                  onClose={() => setOpenDevice(null)}
                />
              ) : openDevice === 'humidifier' ? (
                <HumidifierCard
                  snapshot={snapshot}
                  busy={busy}
                  onToggle={onToggle}
                  onSetSensor={onSetSensor}
                  onClose={() => setOpenDevice(null)}
                />
              ) : (
                <FloorsCard
                  snapshot={snapshot}
                  busy={busy}
                  onToggle={onToggle}
                  onAll={onFloorsAll}
                  onSetSensor={onSetSensor}
                  onClose={() => setOpenDevice(null)}
                />
              )}
            </div>
          </div>
        ) : null}
          </section>
        </div>

        <div className="home-top-agenda">
          <HomeAgendaCard
            tasks={tasks}
            todayIso={clock.localIso}
            togglingId={togglingTaskId}
            onToggleTask={onToggleTask}
            onOpenTasks={onOpenTasks}
          />
        </div>

        <section className="block home-climate-block">
        <h2>Климат</h2>
        <div className="climate-grid">
          <ClimateCard
            title="Спальня"
            prefix="bed"
            snapshot={snapshot}
            breezer={BREEZER_BED}
            trv={TRV_BED}
            humidifier={humidifierRoom === 'bed' ? humidifierAction : undefined}
            onOpenBreezer={() => setOpenBreezerId(BREEZER_BED.id)}
            onOpenTrv={() => setOpenTrvId(TRV_BED.id)}
            onOpenParams={() => setOpenRoomParams('bed')}
          />
          <ClimateCard
            title="Гостиная"
            prefix="liv"
            snapshot={snapshot}
            breezer={BREEZER_KIDS}
            trv={TRV_KIDS}
            humidifier={humidifierRoom === 'liv' ? humidifierAction : undefined}
            onOpenBreezer={() => setOpenBreezerId(BREEZER_KIDS.id)}
            onOpenTrv={() => setOpenTrvId(TRV_KIDS.id)}
            onOpenParams={() => setOpenRoomParams('liv')}
          />
          <ClimateCard
            title="Кухня"
            prefix="kitchen"
            showCo2={false}
            snapshot={snapshot}
            actionBtn={{
              title: 'Вытяжка, кухня',
              subtitle: kitchenHoodSub,
              on: kitchenHoodCycling,
              offline: kitchenHoodOffline,
              disabled: Boolean(busy['kitchen-hood-off']) || kitchenHoodCycling,
              badge: kitchenHoodCycling ? 'Сброс…' : 'Выкл',
              onClick: () => onToggle('kitchen-hood-off', true),
            }}
            trv={TRV_KITCHEN}
            humidifier={humidifierRoom === 'kitchen' ? humidifierAction : undefined}
            onOpenTrv={() => setOpenTrvId(TRV_KITCHEN.id)}
          />
          <ClimateCard
            title="Ванная"
            prefix="bath"
            showCo2={false}
            snapshot={snapshot}
            actionBtn={{
              title: 'Вытяжка, ванная',
              subtitle: hoodOn ? 'Включена' : 'Выключена',
              on: hoodOn,
              disabled: Boolean(busy['bath-hood']),
              badge: hoodOn ? 'Вкл' : 'Выкл',
              onClick: () => onToggle('bath-hood', !hoodOn),
            }}
            humidifier={humidifierRoom === 'bath' ? humidifierAction : undefined}
          />
          <div className={humidifierRoom === 'separate' ? 'climate-side-stack' : 'climate-side-stack is-single'}>
            <button
              type="button"
              className={floorsAnyOn ? 'tile climate-side-tile is-on' : 'tile climate-side-tile'}
              aria-expanded={openDevice === 'floors'}
              onClick={() => setOpenDevice('floors')}
            >
              <span className={floorsAnyOn ? 'tile-icon is-on' : 'tile-icon'}>
                <IconFloor />
              </span>
              <span className="climate-side-copy">
                <strong>Тёплые полы</strong>
                <span>{floorsAnyOn ? `В работе: ${floorsHeatingCount} из ${FLOORS.length}` : 'Выключены'}</span>
              </span>
              <span className="climate-breezer-arrow" aria-hidden="true">
                ›
              </span>
            </button>
            {humidifierRoom === 'separate' ? (
              <button
                type="button"
                className={
                  humidifierOffline
                    ? 'tile climate-side-tile is-offline'
                    : humidifierLowWater
                      ? 'tile climate-side-tile is-warn'
                      : humidifierOn
                        ? 'tile climate-side-tile is-on'
                        : 'tile climate-side-tile'
                }
                aria-expanded={openDevice === 'humidifier'}
                onClick={() => setOpenDevice('humidifier')}
              >
                <span className={humidifierOn && !humidifierOffline ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconDrop />
                </span>
                <span className="climate-side-copy">
                  <strong>Увлажнитель</strong>
                  <span>{humidifierSub}</span>
                </span>
                <span className="climate-breezer-arrow" aria-hidden="true">
                  ›
                </span>
              </button>
            ) : null}
          </div>
        </div>
        {activeBreezer ? (
          <div
            className="modal-scrim"
            role="presentation"
            onClick={() => setOpenBreezerId(null)}
          >
            <div
              className="breezer-modal"
              role="dialog"
              aria-modal="true"
              aria-label={activeBreezer.title}
              onClick={(event) => event.stopPropagation()}
            >
              <BreezerCard
                title={activeBreezer.title}
                prefix={activeBreezer.prefix}
                relayId={activeBreezer.id}
                autoRelayId={activeBreezer.autoRelayId}
                autoStatusId={activeBreezer.autoStatusId}
                snapshot={snapshot}
                busy={busy}
                onToggle={onToggle}
                onSetSensor={onSetSensor}
                onClose={() => setOpenBreezerId(null)}
              />
            </div>
          </div>
        ) : null}
        {activeTrv ? (
          <div
            className="modal-scrim"
            role="presentation"
            onClick={() => setOpenTrvId(null)}
          >
            <div
              className="device-modal"
              role="dialog"
              aria-modal="true"
              aria-label={activeTrv.title}
              onClick={(event) => event.stopPropagation()}
            >
              <TrvCard
                trv={activeTrv}
                snapshot={snapshot}
                busy={busy}
                onToggle={onToggle}
                onSetSensor={onSetSensor}
                onClose={() => setOpenTrvId(null)}
              />
            </div>
          </div>
        ) : null}
        {scenesOpen ? (
          <div
            className="modal-scrim"
            role="presentation"
            onClick={() => setScenesOpen(false)}
          >
            <div
              className="device-modal device-modal-wide"
              role="dialog"
              aria-modal="true"
              aria-label="Сценарии"
              onClick={(event) => event.stopPropagation()}
            >
              <ScenesModalCard
                airOutOn={airOutOn}
                airOutCountdown={airOutCountdown}
                airOutBusy={Boolean(busy['air-out'])}
                newYearOn={newYearOn}
                newYearBusy={Boolean(busy['new-year'])}
                onToggleAirOut={() => onToggle('air-out', !airOutOn)}
                onToggleNewYear={() => onToggle('new-year', !newYearOn)}
                onClose={() => setScenesOpen(false)}
              />
            </div>
          </div>
        ) : null}
        {openRoomParams ? (
          <div
            className="modal-scrim"
            role="presentation"
            onClick={() => setOpenRoomParams(null)}
          >
            <div
              className="device-modal"
              role="dialog"
              aria-modal="true"
              aria-label={openRoomParams === 'bed' ? 'Спальня · параметры' : 'Гостиная · параметры'}
              onClick={(event) => event.stopPropagation()}
            >
              <RoomParamsCard
                title={openRoomParams === 'bed' ? 'Спальня' : 'Гостиная'}
                prefix={openRoomParams}
                snapshot={snapshot}
                onClose={() => setOpenRoomParams(null)}
              />
            </div>
          </div>
        ) : null}
        </section>
      </div>
    </div>
  )
}

function TrashChipButton({
  trashNeeded,
  onTrashToggle,
  className = '',
}: {
  trashNeeded: boolean
  onTrashToggle: () => void
  className?: string
}) {
  const extra = className ? ` ${className}` : ''
  return trashNeeded ? (
    <button
      type="button"
      className={`status-chip is-loud is-air-warn status-chip-btn${extra}`}
      title="Нажмите, когда вынесли мусор"
      aria-pressed={true}
      onClick={onTrashToggle}
    >
      <IconTrash />
      Вынести мусор · ✓
    </button>
  ) : (
    <button
      type="button"
      className={`status-chip is-muted-action status-chip-btn${extra}`}
      title="Отметить, что нужно вынести мусор"
      aria-pressed={false}
      onClick={onTrashToggle}
    >
      <IconTrash />
      Мусор
    </button>
  )
}

function StatusChips({
  apiOk,
  leakMode,
  gasAlarm,
  gasFault,
  onBattery,
  batteryLabel,
  airLevel,
  showAir = true,
  trashNeeded,
  onTrashToggle,
  offlineBreezers,
  homeMode,
  securityState,
}: {
  apiOk: boolean
  leakMode: boolean
  gasAlarm: boolean
  gasFault: boolean
  onBattery: boolean
  batteryLabel: string
  airLevel: AirLevel
  showAir?: boolean
  trashNeeded: boolean
  onTrashToggle: () => void
  offlineBreezers: string[]
  homeMode?: string
  securityState?: string
}) {
  const normalizedMode = (homeMode ?? '').trim().toLowerCase()
  const normalizedSecurity = (securityState ?? '').trim().toLowerCase()
  return (
    <>
      {apiOk ? <span className="status-chip is-ok">Связь</span> : <span className="status-chip is-alarm">Нет связи</span>}
      {normalizedMode === 'leaving' ? (
        <span className="status-chip is-warn">Ухожу (20 с)…</span>
      ) : normalizedMode === 'away' || normalizedSecurity === 'armed_away' ? (
        <span className="status-chip is-warn">Away · Охрана</span>
      ) : normalizedMode === 'night' ? (
        <span className="status-chip is-warn">Ночь</span>
      ) : apiOk ? (
        <span className="status-chip is-ok">Дома</span>
      ) : null}
      <TrashChipButton trashNeeded={trashNeeded} onTrashToggle={onTrashToggle} />
      {gasAlarm ? (
        <span className="status-chip is-alarm is-loud">
          <IconGas />
          Датчик газа
        </span>
      ) : null}
      {gasFault ? (
        <span className="status-chip is-alarm is-loud">
          <IconGas />
          Неисправность газа
        </span>
      ) : null}
      {leakMode ? <span className="status-chip is-alarm is-loud">Протечка</span> : null}
      {showAir && airLevel !== 'ok' ? (
        <span className={airLevel === 'alarm' ? 'status-chip is-loud is-air-alarm' : 'status-chip is-loud is-air-warn'}>
          Требуется проветривание
        </span>
      ) : null}
      {offlineBreezers.length > 0 ? (
        <span className="status-chip is-alarm is-loud">
          <IconFan />
          Приточка нет связи: {offlineBreezers.join(', ')}
        </span>
      ) : null}
      {onBattery ? (
        <span className="status-chip is-warn">
          Батарея {batteryLabel}
        </span>
      ) : null}
    </>
  )
}

function formatVacuumState(value?: string) {
  const state = (value ?? '').trim().toLowerCase()
  if (!state) {
    return 'Нет связи'
  }
  if (state === 'cleaning' || state === 'clean') {
    return 'Убирает'
  }
  if (state === 'returning' || state === 'returning_home' || state === 'return_to_base') {
    return 'На базу'
  }
  if (state === 'docked' || state === 'charging' || state === 'idle') {
    return state === 'idle' ? 'Стоит' : 'На базе'
  }
  if (state === 'paused' || state === 'pause') {
    return 'Пауза'
  }
  if (state === 'error') {
    return 'Ошибка'
  }
  return value ?? '—'
}

function vacuumIsActive(value?: string) {
  const state = (value ?? '').trim().toLowerCase()
  return state === 'cleaning' || state === 'clean' || state === 'returning' || state === 'returning_home'
}

const VACUUM_DAYS = [
  { id: 1, short: 'Пн' },
  { id: 2, short: 'Вт' },
  { id: 3, short: 'Ср' },
  { id: 4, short: 'Чт' },
  { id: 5, short: 'Пт' },
  { id: 6, short: 'Сб' },
  { id: 7, short: 'Вс' },
] as const

function formatVacuumDays(days: number[]) {
  const sorted = [...days].sort((a, b) => a - b)
  const key = sorted.join(',')
  if (key === '1,2,3,4,5,6,7') {
    return 'Каждый день'
  }
  if (key === '1,2,3,4,5') {
    return 'Будни'
  }
  if (key === '6,7') {
    return 'Выходные'
  }
  return sorted
    .map((d) => VACUUM_DAYS.find((x) => x.id === d)?.short ?? String(d))
    .join(', ')
}

function formatShortIsoDate(iso?: string | null) {
  if (!iso) {
    return ''
  }
  const parts = iso.split('-')
  return parts.length === 3 ? `${parts[2]}.${parts[1]}` : iso
}

function VacuumCard({
  snapshot,
  busy,
  onSetSensor,
  schedules,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
  onClose,
}: {
  snapshot: Snapshot | null
  busy: Record<string, boolean>
  onSetSensor: (id: string, value: string) => void
  schedules: VacuumSchedule[]
  onCreateSchedule: (input: CreateVacuumScheduleInput) => Promise<void>
  onToggleSchedule: (schedule: VacuumSchedule) => Promise<void>
  onDeleteSchedule: (id: number) => Promise<void>
  onClose?: () => void
}) {
  const state = snapshot?.sensors['vacuum-state']?.value
  const battery = snapshot?.sensors['vacuum-battery']
  const cardBusy = Boolean(busy['vacuum-command'])
  const active = vacuumIsActive(state)

  const [formOpen, setFormOpen] = useState(false)
  const [kind, setKind] = useState<'recurring' | 'once'>('recurring')
  const [timeOfDay, setTimeOfDay] = useState('11:00')
  const [days, setDays] = useState<number[]>([1, 3, 5])
  const [runDate, setRunDate] = useState('')
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [pendingId, setPendingId] = useState<number | null>(null)

  function toggleDay(dayId: number) {
    setDays((current) =>
      current.includes(dayId)
        ? current.filter((d) => d !== dayId)
        : [...current, dayId].sort((a, b) => a - b),
    )
  }

  async function handleQuickDelay(minutes: number) {
    setSaving(true)
    try {
      await onCreateSchedule({
        delayMinutes: minutes,
        label: minutes < 60 ? `Через ${minutes} мин` : `Через ${minutes / 60} ч`,
      })
    } catch {
      // toast handled upstream
    } finally {
      setSaving(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (kind === 'recurring' && days.length === 0) {
      return
    }
    setSaving(true)
    try {
      await onCreateSchedule({
        kind,
        timeOfDay,
        days: kind === 'recurring' ? days : undefined,
        runDate: kind === 'once' ? runDate || null : null,
        label: label.trim(),
      })
      setLabel('')
      setRunDate('')
      setFormOpen(false)
    } catch {
      // toast handled upstream
    } finally {
      setSaving(false)
    }
  }

  return (
    <article className={active ? 'tile tile-room floors-card is-on' : 'tile tile-room floors-card'}>
      <div className="room-head floors-head">
        <span className={active ? 'tile-icon is-on' : 'tile-icon'}>
          <IconVacuum />
        </span>
        <h3>Пылесос</h3>
        {onClose ? (
          <button
            type="button"
            className="lights-sheet-close"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <IconClose />
          </button>
        ) : null}
      </div>
      <p className="tile-meta breezer-meta">
        <span>{formatVacuumState(state)}</span>
        <span>Заряд {formatValue(battery)}</span>
      </p>
      <div className="breezer-presets vacuum-actions">
        <button
          type="button"
          className={active && (state ?? '').toLowerCase().includes('clean') ? 'breezer-chip is-on' : 'breezer-chip'}
          disabled={cardBusy}
          onClick={() => onSetSensor('vacuum-command', 'start')}
        >
          Старт
        </button>
        <button
          type="button"
          className="breezer-chip"
          disabled={cardBusy}
          onClick={() => onSetSensor('vacuum-command', 'pause')}
        >
          Пауза
        </button>
        <button
          type="button"
          className="breezer-chip"
          disabled={cardBusy}
          onClick={() => onSetSensor('vacuum-command', 'dock')}
        >
          На базу
        </button>
      </div>

      <div className="vacuum-schedule-section">
        <div className="vacuum-schedule-head">
          <h4 className="vacuum-schedule-title">Расписание и таймер</h4>
          <button
            type="button"
            className="vacuum-quick-btn is-primary"
            disabled={saving}
            onClick={() => setFormOpen((v) => !v)}
          >
            {formOpen ? 'Скрыть' : '+ Новое'}
          </button>
        </div>

        <div className="vacuum-quick-row">
          <button
            type="button"
            className="vacuum-quick-btn"
            disabled={saving}
            onClick={() => void handleQuickDelay(30)}
          >
            +30 мин
          </button>
          <button
            type="button"
            className="vacuum-quick-btn"
            disabled={saving}
            onClick={() => void handleQuickDelay(60)}
          >
            +1 ч
          </button>
          <button
            type="button"
            className="vacuum-quick-btn"
            disabled={saving}
            onClick={() => void handleQuickDelay(120)}
          >
            +2 ч
          </button>
        </div>

        {formOpen ? (
          <form className="vacuum-form" onSubmit={(e) => void handleSubmit(e)}>
            <div className="vacuum-form-tabs">
              <button
                type="button"
                className={kind === 'recurring' ? 'breezer-chip is-on' : 'breezer-chip'}
                onClick={() => setKind('recurring')}
              >
                Расписание
              </button>
              <button
                type="button"
                className={kind === 'once' ? 'breezer-chip is-on' : 'breezer-chip'}
                onClick={() => setKind('once')}
              >
                Один раз
              </button>
            </div>

            <div className="vacuum-form-row">
              <label className="vacuum-form-field">
                Время (МСК)
                <input
                  type="time"
                  value={timeOfDay}
                  onChange={(e) => setTimeOfDay(e.target.value)}
                  required
                />
              </label>
              {kind === 'once' ? (
                <label className="vacuum-form-field">
                  Дата (по умолч. ближ.)
                  <input
                    type="date"
                    value={runDate}
                    onChange={(e) => setRunDate(e.target.value)}
                  />
                </label>
              ) : null}
              <label className="vacuum-form-field">
                Подпись
                <input
                  type="text"
                  placeholder="Напр. Будни"
                  maxLength={60}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                />
              </label>
            </div>

            {kind === 'recurring' ? (
              <>
                <div className="vacuum-quick-row">
                  <button
                    type="button"
                    className="vacuum-quick-btn"
                    onClick={() => setDays([1, 2, 3, 4, 5])}
                  >
                    Будни
                  </button>
                  <button
                    type="button"
                    className="vacuum-quick-btn"
                    onClick={() => setDays([6, 7])}
                  >
                    Выходные
                  </button>
                  <button
                    type="button"
                    className="vacuum-quick-btn"
                    onClick={() => setDays([1, 2, 3, 4, 5, 6, 7])}
                  >
                    Каждый день
                  </button>
                </div>
                <div className="vacuum-days-grid">
                  {VACUUM_DAYS.map((day) => (
                    <button
                      key={day.id}
                      type="button"
                      className={days.includes(day.id) ? 'vacuum-day-btn is-on' : 'vacuum-day-btn'}
                      onClick={() => toggleDay(day.id)}
                    >
                      {day.short}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            <div className="vacuum-quick-row">
              <button
                type="submit"
                className="breezer-chip is-on"
                disabled={saving || (kind === 'recurring' && days.length === 0)}
              >
                {saving ? 'Сохраняем…' : 'Сохранить'}
              </button>
              <button
                type="button"
                className="breezer-chip"
                disabled={saving}
                onClick={() => setFormOpen(false)}
              >
                Отмена
              </button>
            </div>
          </form>
        ) : null}

        {schedules.length === 0 ? (
          <p className="vacuum-schedule-empty">Расписание пока не задано.</p>
        ) : (
          <div className="vacuum-schedule-list">
            {schedules.map((item) => {
              const cadence =
                item.kind === 'once'
                  ? `Один раз${item.runDate ? ` · ${formatShortIsoDate(item.runDate)}` : ''}`
                  : formatVacuumDays(item.days)
              const warnStatus =
                item.lastRunStatus.startsWith('skipped') ||
                item.lastRunStatus === 'error' ||
                item.lastRunStatus === 'missed'
              return (
                <div
                  key={item.id}
                  className={item.enabled ? 'vacuum-schedule-row is-on' : 'vacuum-schedule-row'}
                >
                  <div className="vacuum-schedule-info">
                    <div className="vacuum-schedule-main">
                      <span className="vacuum-schedule-time">{item.timeOfDay}</span>
                      <span className="vacuum-schedule-cadence">
                        {cadence}
                        {item.label ? ` · ${item.label}` : ''}
                      </span>
                    </div>
                    {item.lastRunDetail ? (
                      <span
                        className={
                          warnStatus ? 'vacuum-schedule-meta is-warn' : 'vacuum-schedule-meta'
                        }
                      >
                        {item.lastRunDetail}
                      </span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={item.enabled ? 'breezer-chip is-on' : 'breezer-chip'}
                    disabled={pendingId === item.id}
                    onClick={() => {
                      setPendingId(item.id)
                      void onToggleSchedule(item).finally(() => setPendingId(null))
                    }}
                  >
                    {item.enabled ? 'Вкл' : 'Выкл'}
                  </button>
                  <button
                    type="button"
                    className="vacuum-schedule-del"
                    aria-label="Удалить таймер"
                    disabled={pendingId === item.id}
                    onClick={() => {
                      setPendingId(item.id)
                      void onDeleteSchedule(item.id).finally(() => setPendingId(null))
                    }}
                  >
                    <IconClose />
                  </button>
                </div>
              )
            })}
          </div>
        )}

        <p className="vacuum-schedule-hint">
          Автозапуск только если пылесос на базе и заряд ≥ 20%.
        </p>
      </div>
    </article>
  )
}

function HumidifierCard({
  snapshot,
  busy,
  onToggle,
  onSetSensor,
  onClose,
}: {
  snapshot: Snapshot | null
  busy: Record<string, boolean>
  onToggle: (id: string, next: boolean) => void
  onSetSensor: (id: string, value: string) => void
  onClose?: () => void
}) {
  const sensors = snapshot?.sensors
  const on = snapshot?.relays['humidifier-power']?.on ?? false
  const dryOn = snapshot?.relays['humidifier-dry']?.on ?? false
  const buzzerOn = snapshot?.relays['humidifier-buzzer']?.on ?? false
  const lockOn = snapshot?.relays['humidifier-lock']?.on ?? false
  const isOffline = sensors?.['humidifier-online']?.value?.trim() === '0'
  const action = (sensors?.['humidifier-action']?.value ?? '').trim().toLowerCase()
  const humidity = sensors?.['humidifier-humidity']
  const target = sensors?.['humidifier-target']
  const water = sensors?.['humidifier-water']
  const temp = sensors?.['humidifier-temp']
  const fan = (sensors?.['humidifier-fan']?.value ?? '').trim().toLowerCase()
  const brightness = (sensors?.['humidifier-brightness']?.value ?? '').trim().toLowerCase()
  const waterRaw = (water?.value ?? '').trim()
  const waterNum = Number(waterRaw)
  const lowWater = !isOffline && waterRaw !== '' && Number.isFinite(waterNum) && waterNum < 15

  const cardBusy = Boolean(
    busy['humidifier-power'] ||
      busy['humidifier-target'] ||
      busy['humidifier-fan'] ||
      busy['humidifier-brightness'] ||
      busy['humidifier-dry'] ||
      busy['humidifier-buzzer'] ||
      busy['humidifier-lock'],
  )

  const remote = target?.value?.trim() ?? ''
  const [draft, setDraft] = useState<string | null>(null)
  const displayValue = draft ?? remote
  const numericCurrent = Number(displayValue.replace(',', '.'))

  function clampHumidity(val: number): string {
    return String(Math.max(30, Math.min(80, Math.round(val))))
  }

  function stepHumidity(delta: number) {
    const base = Number.isFinite(numericCurrent) && displayValue !== '' ? numericCurrent : 55
    setDraft(clampHumidity(base + delta))
  }

  function applyTarget() {
    const parsed = Number(displayValue.replace(',', '.'))
    if (!Number.isFinite(parsed)) {
      return
    }
    const clean = clampHumidity(parsed)
    setDraft(null)
    onSetSensor('humidifier-target', clean)
  }

  const isDirty = draft !== null && !valuesMatch(draft, remote)
  const statusText = !on
    ? 'Выключен'
    : action === 'humidifying'
      ? 'Увлажняет'
      : action === 'idle'
        ? 'Ожидание'
        : 'Включён'

  return (
    <article
      className={
        isOffline
          ? 'tile tile-room floors-card is-offline'
          : on
            ? 'tile tile-room floors-card is-on'
            : 'tile tile-room floors-card'
      }
    >
      <div className="room-head floors-head">
        <span className={on && !isOffline ? 'tile-icon is-on' : 'tile-icon'}>
          <IconDrop />
        </span>
        <h3>Увлажнитель</h3>
        <button
          type="button"
          className={on ? 'floor-master is-on' : 'floor-master'}
          disabled={cardBusy}
          aria-pressed={on}
          onClick={() => onToggle('humidifier-power', !on)}
        >
          {on ? 'Выкл' : 'Вкл'}
        </button>
        {onClose ? (
          <button
            type="button"
            className="lights-sheet-close"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <IconClose />
          </button>
        ) : null}
      </div>
      <p className="tile-meta breezer-meta">
        {isOffline ? <span className="breezer-offline-badge">Нет связи (HA)</span> : null}
        {lowWater ? <span className="breezer-offline-badge">Мало воды ({Math.round(waterNum)}%)</span> : null}
        <span>{statusText}</span>
        {humidity?.value ? <span>Влажность {formatValue(humidity)}</span> : null}
        {waterRaw ? <span>Вода {formatValue(water)}</span> : null}
        {temp?.value ? <span>{formatValue(temp)}</span> : null}
      </p>

      <label className="breezer-label">Целевая влажность (30–80%)</label>
      <div className="trv-stepper">
        <button
          type="button"
          className="trv-step-btn"
          aria-label="Уменьшить на 5%"
          disabled={cardBusy}
          onClick={() => stepHumidity(-5)}
        >
          −
        </button>
        <input
          type="number"
          inputMode="numeric"
          step="1"
          min="30"
          max="80"
          className="trv-temp-input"
          value={displayValue}
          disabled={cardBusy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              applyTarget()
            }
          }}
        />
        <span className="trv-unit">%</span>
        <button
          type="button"
          className="trv-step-btn"
          aria-label="Увеличить на 5%"
          disabled={cardBusy}
          onClick={() => stepHumidity(5)}
        >
          +
        </button>
        <button
          type="button"
          className={isDirty ? 'floor-apply is-dirty' : 'floor-apply'}
          disabled={cardBusy || !isDirty}
          aria-label="Применить целевую влажность"
          onClick={applyTarget}
        >
          <IconCheck />
        </button>
      </div>

      <span className="breezer-label">Скорость</span>
      <div className="breezer-presets">
        {HUMIDIFIER_FANS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={fan === item.id ? 'breezer-chip is-on' : 'breezer-chip'}
            disabled={cardBusy}
            aria-pressed={fan === item.id}
            onClick={() => onSetSensor('humidifier-fan', item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <details className="spoiler">
        <summary>Дополнительно</summary>
        <span className="breezer-label">Подсветка</span>
        <div className="breezer-presets">
          {HUMIDIFIER_BRIGHTNESS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={brightness === item.id ? 'breezer-chip is-on' : 'breezer-chip'}
              disabled={cardBusy}
              aria-pressed={brightness === item.id}
              onClick={() => onSetSensor('humidifier-brightness', item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="breezer-presets" style={{ marginTop: '0.6rem' }}>
          <button
            type="button"
            className={dryOn ? 'breezer-chip is-on' : 'breezer-chip'}
            disabled={cardBusy}
            aria-pressed={dryOn}
            onClick={() => onToggle('humidifier-dry', !dryOn)}
          >
            Сушка
          </button>
          <button
            type="button"
            className={buzzerOn ? 'breezer-chip is-on' : 'breezer-chip'}
            disabled={cardBusy}
            aria-pressed={buzzerOn}
            onClick={() => onToggle('humidifier-buzzer', !buzzerOn)}
          >
            Звук
          </button>
          <button
            type="button"
            className={lockOn ? 'breezer-chip is-on' : 'breezer-chip'}
            disabled={cardBusy}
            aria-pressed={lockOn}
            onClick={() => onToggle('humidifier-lock', !lockOn)}
          >
            Защита от детей
          </button>
        </div>
      </details>
    </article>
  )
}

function formatAsp100Preset(value?: string) {
  const normalized = (value ?? '').trim().toLowerCase()
  const match = ASP100_PRESETS.find((preset) => preset.id === normalized)
  return match?.label ?? (normalized || '—')
}

function BreezerCard({
  title,
  prefix,
  relayId,
  autoRelayId,
  autoStatusId,
  snapshot,
  busy,
  onToggle,
  onSetSensor,
  onClose,
}: {
  title: string
  prefix: string
  relayId: string
  autoRelayId: string
  autoStatusId: string
  snapshot: Snapshot | null
  busy: Record<string, boolean>
  onToggle: (id: string, next: boolean) => void
  onSetSensor: (id: string, value: string) => void
  onClose?: () => void
}) {
  const on = snapshot?.relays[relayId]?.on ?? false
  const autoOn = snapshot?.relays[autoRelayId]?.on ?? false
  const autoStatus = (snapshot?.sensors[autoStatusId]?.value ?? '').trim()
  const speed = snapshot?.sensors[`${prefix}-speed`]?.value ?? ''
  const preset = (snapshot?.sensors[`${prefix}-preset`]?.value ?? '').trim().toLowerCase()
  const melody = (snapshot?.sensors[`${prefix}-melody`]?.value ?? '').trim().toLowerCase()
  const setpoint = snapshot?.sensors[`${prefix}-setpoint`]
  const current = snapshot?.sensors[`${prefix}-temp`]
  const filter = snapshot?.sensors[`${prefix}-filter`]
  const isOffline = snapshot?.sensors[`${prefix}-online`]?.value?.trim() === '0'
  const cardBusy = Boolean(
    busy[relayId] ||
      busy[autoRelayId] ||
      busy[`${prefix}-speed`] ||
      busy[`${prefix}-preset`] ||
      busy[`${prefix}-setpoint`] ||
      busy[`${prefix}-melody`],
  )
  const remote = setpoint?.value ?? ''
  const [draft, setDraft] = useState(remote)
  useEffect(() => {
    setDraft(remote)
  }, [remote])

  return (
    <article
      className={
        isOffline
          ? 'tile tile-room floors-card is-offline'
          : on
            ? 'tile tile-room floors-card is-on'
            : 'tile tile-room floors-card'
      }
    >
      <div className="room-head floors-head">
        <span className={on && !isOffline ? 'tile-icon is-on' : 'tile-icon'}>
          <IconFan />
        </span>
        <h3>{title}</h3>
        <button
          type="button"
          className={on ? 'floor-master is-on' : 'floor-master'}
          disabled={cardBusy}
          aria-pressed={on}
          onClick={() => onToggle(relayId, !on)}
        >
          {on ? 'Выкл' : 'Вкл'}
        </button>
        {onClose ? (
          <button
            type="button"
            className="lights-sheet-close"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <IconClose />
          </button>
        ) : null}
      </div>
      <p className="tile-meta breezer-meta">
        {isOffline ? <span className="breezer-offline-badge">Нет связи (HA)</span> : null}
        <span>{on ? formatAsp100Preset(preset) : 'Выключена'}</span>
        <span>{formatValue(current)}</span>
        {filter?.value ? <span>Фильтр {formatValue(filter)}</span> : null}
      </p>
      <div className="breezer-auto-row">
        <button
          type="button"
          className={autoOn ? 'breezer-chip breezer-auto-btn is-on' : 'breezer-chip breezer-auto-btn'}
          disabled={cardBusy}
          aria-pressed={autoOn}
          onClick={() => onToggle(autoRelayId, !autoOn)}
        >
          <span>Авто по CO₂</span>
          <span className="breezer-auto-status">{autoStatus || (autoOn ? 'Вкл' : 'Выкл')}</span>
        </button>
      </div>
      <label className="breezer-label">Уставка нагрева</label>
      <label className="floor-setpoint">
        <input
          type="number"
          inputMode="decimal"
          step="1"
          min="5"
          max="25"
          value={draft}
          disabled={cardBusy}
          aria-label={`${title}, уставка`}
          onChange={(event) => setDraft(event.target.value)}
        />
        <span>{setpoint?.unit || '°C'}</span>
        <button
          type="button"
          className="floor-apply"
          disabled={cardBusy || draft.trim() === '' || draft.trim() === remote.trim()}
          aria-label={`Применить уставку: ${title}`}
          onClick={() => onSetSensor(`${prefix}-setpoint`, draft.trim())}
        >
          <IconCheck />
        </button>
      </label>
      <span className="breezer-label">Скорость</span>
      <div className="breezer-speeds">
        {ASP100_SPEEDS.map((level) => (
          <button
            key={level}
            type="button"
            className={speed === String(level) ? 'breezer-chip is-on' : 'breezer-chip'}
            disabled={cardBusy}
            aria-pressed={speed === String(level)}
            onClick={() => onSetSensor(`${prefix}-speed`, String(level))}
          >
            {level}
          </button>
        ))}
      </div>
      <span className="breezer-label">Режим</span>
      <div className="breezer-presets">
        {ASP100_PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={preset === item.id ? 'breezer-chip is-on' : 'breezer-chip'}
            disabled={cardBusy}
            aria-pressed={preset === item.id}
            onClick={() => onSetSensor(`${prefix}-preset`, item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <details className="spoiler">
        <summary>Мелодия</summary>
        <div className="breezer-presets">
          {ASP100_MELODIES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={melody === item.id ? 'breezer-chip is-on' : 'breezer-chip'}
              disabled={cardBusy}
              aria-pressed={melody === item.id}
              onClick={() => onSetSensor(`${prefix}-melody`, item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </details>
    </article>
  )
}

function FloorsCard({
  snapshot,
  busy,
  onToggle,
  onAll,
  onSetSensor,
  onClose,
}: {
  snapshot: Snapshot | null
  busy: Record<string, boolean>
  onToggle: (id: string, next: boolean) => void
  onAll: (on: boolean) => void
  onSetSensor: (id: string, value: string) => void
  onClose?: () => void
}) {
  const anyOn = FLOORS.some((floor) => snapshot?.relays[floor.id]?.on)
  const heatingCount = FLOORS.filter((floor) => snapshot?.relays[floor.id]?.on).length
  const allBusy = Boolean(busy['floor-all'] || FLOORS.some((floor) => busy[floor.id]))

  const list = (
    <div className="floor-list">
      {FLOORS.map((floor) => (
        <FloorRow
          key={floor.id}
          label={floor.label}
          on={snapshot?.relays[floor.id]?.on ?? false}
          run={formatRunState(snapshot?.sensors[floor.run]?.value)}
          setpoint={snapshot?.sensors[floor.setpoint]}
          busy={Boolean(busy[floor.id] || busy[floor.setpoint] || busy['floor-all'])}
          onToggle={() => onToggle(floor.id, !(snapshot?.relays[floor.id]?.on ?? false))}
          onApply={(value) => onSetSensor(floor.setpoint, value)}
        />
      ))}
    </div>
  )

  return (
    <article className={anyOn ? 'tile tile-room floors-card is-on' : 'tile tile-room floors-card'}>
      <div className="room-head floors-head">
        <span className={anyOn ? 'tile-icon is-on' : 'tile-icon'}>
          <IconFloor />
        </span>
        <h3>Тёплые полы</h3>
        <button
          type="button"
          className={anyOn ? 'floor-master is-on' : 'floor-master'}
          disabled={allBusy}
          aria-pressed={anyOn}
          onClick={() => onAll(!anyOn)}
        >
          {anyOn ? 'Выкл все' : 'Вкл все'}
        </button>
        {onClose ? (
          <button
            type="button"
            className="lights-sheet-close"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <IconClose />
          </button>
        ) : null}
      </div>
      <p className="tile-meta">
        {anyOn ? `В работе: ${heatingCount} из ${FLOORS.length}` : 'Выключены'}
      </p>
      {onClose ? (
        <div className="floor-modal-body">{list}</div>
      ) : (
        <details className="spoiler">
          <summary>Детальное управление</summary>
          {list}
        </details>
      )}
    </article>
  )
}

function FloorRow({
  label,
  on,
  run,
  setpoint,
  busy,
  onToggle,
  onApply,
}: {
  label: string
  on: boolean
  run: string
  setpoint?: SensorState
  busy: boolean
  onToggle: () => void
  onApply: (value: string) => void
}) {
  const remote = setpoint?.value ?? ''
  const [draft, setDraft] = useState<string | null>(null)
  const displayVal = draft ?? remote
  const isDirty = draft !== null && displayVal.trim() !== '' && displayVal.trim() !== remote.trim()

  function submitTemp() {
    const clean = displayVal.trim()
    if (!clean) {
      return
    }
    setDraft(null)
    onApply(clean)
  }

  return (
    <div className={on ? 'floor-row is-on' : 'floor-row'}>
      <div className="floor-row-info">
        <strong>{label}</strong>
        <span>{on ? (run && run !== '—' ? run : 'включён') : 'выключен'}</span>
      </div>
      <button
        type="button"
        className={on ? 'floor-power-btn is-on' : 'floor-power-btn'}
        disabled={busy}
        aria-pressed={on}
        onClick={onToggle}
      >
        {on ? 'Вкл' : 'Выкл'}
      </button>
      <label className="floor-setpoint">
        <input
          type="number"
          inputMode="decimal"
          step="0.5"
          min="5"
          max="40"
          value={displayVal}
          disabled={busy}
          aria-label={`${label}, температура`}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submitTemp()
            }
          }}
        />
        <span>{setpoint?.unit || '°C'}</span>
        <button
          type="button"
          className={isDirty ? 'floor-apply is-dirty' : 'floor-apply'}
          disabled={busy || !isDirty}
          aria-label="Применить температуру"
          onClick={submitTemp}
        >
          <IconCheck />
        </button>
      </label>
    </div>
  )
}

function ClimateCard({
  title,
  prefix,
  showCo2 = true,
  snapshot,
  breezer,
  actionBtn,
  hoodPlaceholder,
  trv,
  humidifier,
  onOpenBreezer,
  onOpenTrv,
  onOpenParams,
}: {
  title: string
  prefix: 'bed' | 'liv' | 'kitchen' | 'bath'
  showCo2?: boolean
  snapshot: Snapshot | null
  breezer?: (typeof BREEZERS)[number]
  actionBtn?: {
    title: string
    subtitle: string
    on?: boolean
    offline?: boolean
    disabled?: boolean
    badge?: string
    onClick: () => void
  }
  hoodPlaceholder?: { title: string; subtitle: string }
  trv?: (typeof TRVS)[number]
  humidifier?: { title: string; subtitle: string; state: 'off' | 'on' | 'warn' | 'offline'; onClick: () => void }
  onOpenBreezer?: () => void
  onOpenTrv?: () => void
  onOpenParams?: () => void
}) {
  const sensors = snapshot?.sensors
  const co2Level = showCo2 ? airLevelFromPpm(readPpm(sensors?.[`${prefix}-co2`])) : 'ok'
  const breezerOn = breezer ? (snapshot?.relays[breezer.id]?.on ?? false) : false
  const breezerAuto = breezer ? (snapshot?.relays[breezer.autoRelayId]?.on ?? false) : false
  const breezerOffline = breezer
    ? sensors?.[`${breezer.prefix}-online`]?.value?.trim() === '0'
    : false
  const breezerSpeed = breezer ? (sensors?.[`${breezer.prefix}-speed`]?.value ?? '').trim() : ''
  const breezerPreset = breezer
    ? (sensors?.[`${breezer.prefix}-preset`]?.value ?? '').trim().toLowerCase()
    : ''
  const breezerSetpoint = breezer ? sensors?.[`${breezer.prefix}-setpoint`] : undefined
  const breezerSummary = breezerOffline
    ? 'Нет связи (HA)'
    : !breezerOn
      ? 'Выключена'
      : [
          breezerSpeed ? `ск. ${breezerSpeed}` : '',
          breezerAuto ? 'Авто' : formatAsp100Preset(breezerPreset),
          breezerSetpoint?.value ? formatValue(breezerSetpoint) : '',
        ]
          .filter(Boolean)
          .join(' · ')

  const trvHeating = trv
    ? (sensors?.[trv.run]?.value ?? '').trim().toLowerCase() === 'heat'
    : false
  const trvLocked = trv ? (snapshot?.relays[trv.lockRelayId]?.on ?? false) : false
  const trvSetpoint = trv ? sensors?.[trv.setpoint] : undefined
  const trvSummary = [
    trvSetpoint?.value ? formatValue(trvSetpoint) : '—',
    trvHeating ? 'Греет' : 'Ожидание',
    trvLocked ? 'Защита' : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <article className="tile tile-room">
      <div className="room-head climate-room-head">
        <span className="tile-icon">
          <IconThermo />
        </span>
        <h3>{title}</h3>
        {onOpenParams ? (
          <button type="button" className="climate-params-btn" onClick={onOpenParams}>
            Ещё <span aria-hidden="true">›</span>
          </button>
        ) : null}
      </div>
      <div className={showCo2 ? 'metric-row' : 'metric-row is-two'}>
        <Metric icon={<IconThermo />} label="Температура" value={formatValue(sensors?.[`${prefix}-temp`])} />
        <Metric icon={<IconDrop />} label="Влажность" value={formatValue(sensors?.[`${prefix}-humidity`])} />
        {showCo2 ? (
          <Metric
            icon={<IconCo2 />}
            label="CO₂"
            value={formatValue(sensors?.[`${prefix}-co2`])}
            warn={co2Level !== 'ok'}
            alarm={co2Level === 'alarm'}
          />
        ) : null}
      </div>
      {breezer && onOpenBreezer ? (
        <button
          type="button"
          className={
            breezerOffline
              ? 'climate-breezer-btn is-offline'
              : breezerOn
                ? 'climate-breezer-btn is-on'
                : 'climate-breezer-btn'
          }
          onClick={onOpenBreezer}
        >
          <span
            className={
              breezerOn && !breezerOffline
                ? 'climate-breezer-icon is-on'
                : 'climate-breezer-icon'
            }
          >
            <IconFan />
          </span>
          <span className="climate-breezer-copy">
            <strong>{breezer.title}</strong>
            <span>{breezerSummary}</span>
          </span>
          <span className="climate-breezer-arrow" aria-hidden="true">
            ›
          </span>
        </button>
      ) : actionBtn ? (
        <button
          type="button"
          className={
            actionBtn.offline
              ? 'climate-breezer-btn is-offline'
              : actionBtn.on
                ? 'climate-breezer-btn is-on'
                : 'climate-breezer-btn'
          }
          disabled={actionBtn.disabled}
          aria-pressed={actionBtn.badge ? Boolean(actionBtn.on) : undefined}
          onClick={actionBtn.onClick}
        >
          <span
            className={
              actionBtn.on && !actionBtn.offline
                ? 'climate-breezer-icon is-on'
                : 'climate-breezer-icon'
            }
          >
            <IconFan />
          </span>
          <span className="climate-breezer-copy">
            <strong>{actionBtn.title}</strong>
            <span>{actionBtn.subtitle}</span>
          </span>
          {actionBtn.badge ? (
            <span className={actionBtn.on ? 'scene-item-pill is-on' : 'scene-item-pill'}>
              {actionBtn.badge}
            </span>
          ) : (
            <span className="climate-breezer-arrow" aria-hidden="true">
              ›
            </span>
          )}
        </button>
      ) : hoodPlaceholder ? (
        <button
          type="button"
          className="climate-breezer-btn is-placeholder"
          disabled
          aria-disabled="true"
        >
          <span className="climate-breezer-icon">
            <IconFan />
          </span>
          <span className="climate-breezer-copy">
            <strong>{hoodPlaceholder.title}</strong>
            <span>{hoodPlaceholder.subtitle}</span>
          </span>
        </button>
      ) : null}
      {trv && onOpenTrv ? (
        <button
          type="button"
          className={trvHeating ? 'climate-breezer-btn is-on' : 'climate-breezer-btn'}
          onClick={onOpenTrv}
        >
          <span className={trvHeating ? 'climate-breezer-icon is-on' : 'climate-breezer-icon'}>
            <IconRadiator />
          </span>
          <span className="climate-breezer-copy">
            <strong>{trv.shortTitle}</strong>
            <span>{trvSummary}</span>
          </span>
          <span className="climate-breezer-arrow" aria-hidden="true">
            ›
          </span>
        </button>
      ) : null}
      {humidifier ? (
        <button
          type="button"
          className={
            humidifier.state === 'offline'
              ? 'climate-breezer-btn is-offline'
              : humidifier.state === 'warn'
                ? 'climate-breezer-btn is-warn'
                : humidifier.state === 'on'
                  ? 'climate-breezer-btn is-on'
                  : 'climate-breezer-btn'
          }
          onClick={humidifier.onClick}
        >
          <span
            className={
              humidifier.state === 'on' || humidifier.state === 'warn'
                ? 'climate-breezer-icon is-on'
                : 'climate-breezer-icon'
            }
          >
            <IconDrop />
          </span>
          <span className="climate-breezer-copy">
            <strong>{humidifier.title}</strong>
            <span>{humidifier.subtitle}</span>
          </span>
          <span className="climate-breezer-arrow" aria-hidden="true">
            ›
          </span>
        </button>
      ) : null}
    </article>
  )
}

function TrvCard({
  trv,
  snapshot,
  busy,
  onToggle,
  onSetSensor,
  onClose,
}: {
  trv: (typeof TRVS)[number]
  snapshot: Snapshot | null
  busy: Record<string, boolean>
  onToggle: (id: string, next: boolean) => void
  onSetSensor: (id: string, value: string) => void
  onClose?: () => void
}) {
  const sensors = snapshot?.sensors
  const setpointSensor = sensors?.[trv.setpoint]
  const localTemp = sensors?.[trv.temp]
  const battery = sensors?.[trv.battery]
  const runningState = (sensors?.[trv.run]?.value ?? '').trim().toLowerCase()
  const isHeating = runningState === 'heat'
  const locked = snapshot?.relays[trv.lockRelayId]?.on ?? false
  const remote = setpointSensor?.value?.trim() ?? ''
  const [draft, setDraft] = useState<string | null>(null)
  const displayValue = draft ?? remote
  const numericCurrent = Number(displayValue.replace(',', '.'))
  const cardBusy = Boolean(busy[trv.setpoint] || busy[trv.lockRelayId])

  function clampTrvTemp(val: number): string {
    const rounded = Math.round(val * 2) / 2
    const clamped = Math.max(4, Math.min(35, rounded))
    return Number.isInteger(clamped) ? String(clamped) : clamped.toFixed(1)
  }

  function stepTemp(delta: number) {
    const base = Number.isFinite(numericCurrent) && displayValue !== '' ? numericCurrent : 21
    setDraft(clampTrvTemp(base + delta))
  }

  function applySetpoint() {
    const parsed = Number(displayValue.replace(',', '.'))
    if (!Number.isFinite(parsed)) {
      return
    }
    const clean = clampTrvTemp(parsed)
    setDraft(null)
    onSetSensor(trv.setpoint, clean)
  }

  const isDirty = draft !== null && !valuesMatch(draft, remote)

  return (
    <article className={isHeating ? 'tile tile-room floors-card is-on' : 'tile tile-room floors-card'}>
      <div className="room-head floors-head">
        <span className={isHeating ? 'tile-icon is-on' : 'tile-icon'}>
          <IconRadiator />
        </span>
        <h3>{trv.title}</h3>
        {onClose ? (
          <button
            type="button"
            className="lights-sheet-close"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <IconClose />
          </button>
        ) : null}
      </div>
      <p className="tile-meta breezer-meta">
        <span>{isHeating ? 'Греет' : 'Ожидание'}</span>
        {localTemp?.value ? <span>На радиаторе {formatValue(localTemp)}</span> : null}
        {battery?.value ? <span>Заряд {formatValue(battery)}</span> : null}
      </p>

      <label className="breezer-label">Температура (4–35 °C)</label>
      <div className="trv-stepper">
        <button
          type="button"
          className="trv-step-btn"
          aria-label="Уменьшить на 0.5 градуса"
          disabled={cardBusy}
          onClick={() => stepTemp(-0.5)}
        >
          −
        </button>
        <input
          type="number"
          inputMode="decimal"
          step="0.5"
          min="4"
          max="35"
          className="trv-temp-input"
          value={displayValue}
          disabled={cardBusy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              applySetpoint()
            }
          }}
        />
        <span className="trv-temp-unit">°C</span>
        <button
          type="button"
          className="trv-step-btn"
          aria-label="Увеличить на 0.5 градуса"
          disabled={cardBusy}
          onClick={() => stepTemp(0.5)}
        >
          +
        </button>
        <button
          type="button"
          className={isDirty ? 'trv-apply-btn is-dirty' : 'trv-apply-btn'}
          disabled={cardBusy || !displayValue}
          onClick={applySetpoint}
        >
          Применить
        </button>
      </div>

      <div className="trv-lock-row">
        <button
          type="button"
          className={locked ? 'breezer-chip breezer-auto-btn is-on' : 'breezer-chip breezer-auto-btn'}
          disabled={cardBusy}
          aria-pressed={locked}
          onClick={() => onToggle(trv.lockRelayId, !locked)}
        >
          <span className="trv-lock-label">
            <IconShield className="trv-lock-icon" />
            Блокировка от детей
          </span>
          <span className="breezer-auto-status">{locked ? 'Включена' : 'Выключена'}</span>
        </button>
      </div>
    </article>
  )
}

function ScenesModalCard({
  airOutOn,
  airOutCountdown,
  airOutBusy,
  newYearOn,
  newYearBusy,
  onToggleAirOut,
  onToggleNewYear,
  onClose,
}: {
  airOutOn: boolean
  airOutCountdown: string
  airOutBusy: boolean
  newYearOn: boolean
  newYearBusy: boolean
  onToggleAirOut: () => void
  onToggleNewYear: () => void
  onClose: () => void
}) {
  return (
    <article className="tile tile-room floors-card">
      <div className="room-head floors-head">
        <span className={airOutOn || newYearOn ? 'tile-icon is-on' : 'tile-icon'}>
          <IconSparkles />
        </span>
        <h3>Сценарии</h3>
        <button
          type="button"
          className="lights-sheet-close"
          aria-label="Закрыть"
          onClick={onClose}
        >
          <IconClose />
        </button>
      </div>
      <div className="scenes-list">
        <button
          type="button"
          className={airOutOn ? 'scene-item-card is-on' : 'scene-item-card'}
          disabled={airOutBusy}
          aria-pressed={airOutOn}
          onClick={onToggleAirOut}
        >
          <span className={airOutOn ? 'tile-icon is-on' : 'tile-icon'}>
            <IconWind />
          </span>
          <span className="scene-item-copy">
            <strong>Проветрить</strong>
            <span>
              {airOutOn
                ? airOutCountdown
                  ? `Активно · осталось ${airOutCountdown} · обе приточки турбо + вытяжка`
                  : 'Активно · обе приточки турбо + вытяжка в ванной'
                : '5 мин · обе приточки турбо + вытяжка в ванной'}
            </span>
          </span>
          <span className={airOutOn ? 'scene-item-pill is-on' : 'scene-item-pill'}>
            {airOutOn ? 'Стоп' : 'Старт'}
          </span>
        </button>

        <button
          type="button"
          className={newYearOn ? 'scene-item-card is-on' : 'scene-item-card'}
          disabled={newYearBusy}
          aria-pressed={newYearOn}
          onClick={onToggleNewYear}
        >
          <span className={newYearOn ? 'tile-icon is-on' : 'tile-icon'} aria-hidden="true">
            🎄
          </span>
          <span className="scene-item-copy">
            <strong>С наступающим</strong>
            <span>{newYearOn ? 'Включено · Ёлка и гирлянды' : 'Выкл · Ёлка и гирлянды'}</span>
          </span>
          <span className={newYearOn ? 'scene-item-pill is-on' : 'scene-item-pill'}>
            {newYearOn ? 'Вкл' : 'Выкл'}
          </span>
        </button>
      </div>
    </article>
  )
}

function RoomParamsCard({
  title,
  prefix,
  snapshot,
  onClose,
}: {
  title: string
  prefix: 'bed' | 'liv'
  snapshot: Snapshot | null
  onClose: () => void
}) {
  const sensors = snapshot?.sensors
  const co2Level = airLevelFromPpm(readPpm(sensors?.[`${prefix}-co2`]))
  return (
    <article className="tile tile-room floors-card">
      <div className="room-head floors-head">
        <span className="tile-icon">
          <IconThermo />
        </span>
        <h3>{title} · датчики</h3>
        <button
          type="button"
          className="lights-sheet-close"
          aria-label="Закрыть"
          onClick={onClose}
        >
          <IconClose />
        </button>
      </div>
      <div className="metric-row">
        <Metric icon={<IconThermo />} label="Температура" value={formatValue(sensors?.[`${prefix}-temp`])} />
        <Metric icon={<IconDrop />} label="Влажность" value={formatValue(sensors?.[`${prefix}-humidity`])} />
        <Metric
          icon={<IconCo2 />}
          label="CO₂"
          value={formatValue(sensors?.[`${prefix}-co2`])}
          warn={co2Level !== 'ok'}
          alarm={co2Level === 'alarm'}
        />
      </div>
      <div className="metric-row compact">
        <Metric icon={<IconLux />} label="Освещённость" value={formatValue(sensors?.[`${prefix}-lux`])} />
        <Metric icon={<IconSound />} label="Шум" value={formatValue(sensors?.[`${prefix}-sound`])} />
        <Metric icon={<IconMotion />} label="Движение" value={formatValue(sensors?.[`${prefix}-motion`])} />
      </div>
    </article>
  )
}

const HA_CONDITION_RU: Record<string, string> = {
  'clear-night': 'Ясно',
  cloudy: 'Облачно',
  fog: 'Туман',
  hail: 'Град',
  lightning: 'Гроза',
  'lightning-rainy': 'Гроза с дождём',
  partlycloudy: 'Переменная облачность',
  pouring: 'Ливень',
  rainy: 'Дождь',
  snowy: 'Снег',
  'snowy-rainy': 'Снег с дождём',
  sleet: 'Мокрый снег',
  sunny: 'Ясно',
  windy: 'Ветрено',
  'windy-variant': 'Ветрено',
  exceptional: 'Особое',
}

const YA_CONDITION_RU: Record<string, string> = {
  clear: 'Ясно',
  'partly-cloudy': 'Малооблачно',
  cloudy: 'Облачно с прояснениями',
  overcast: 'Пасмурно',
  drizzle: 'Морось',
  'light-rain': 'Небольшой дождь',
  rain: 'Дождь',
  'moderate-rain': 'Умеренный дождь',
  'heavy-rain': 'Сильный дождь',
  'continuous-heavy-rain': 'Затяжной сильный дождь',
  showers: 'Ливень',
  sleet: 'Мокрый снег',
  'wet-snow': 'Дождь со снегом',
  'light-snow': 'Небольшой снег',
  snow: 'Снег',
  'snow-showers': 'Снегопад',
  hail: 'Град',
  thunderstorm: 'Гроза',
  'thunderstorm-with-rain': 'Гроза с дождём',
  'thunderstorm-with-hail': 'Гроза с градом',
  'partly-cloudy-and-light-rain': 'Малооблачно, небольшой дождь',
  'partly-cloudy-and-rain': 'Малооблачно, дождь',
  'overcast-and-rain': 'Пасмурно, сильный дождь',
  'overcast-thunderstorms-with-rain': 'Сильный дождь с грозой',
  'cloudy-and-light-rain': 'Облачно, небольшой дождь',
  'overcast-and-light-rain': 'Пасмурно, небольшой дождь',
  'cloudy-and-rain': 'Облачно, дождь',
  'overcast-and-wet-snow': 'Дождь со снегом',
  'partly-cloudy-and-light-snow': 'Небольшой снег',
  'partly-cloudy-and-snow': 'Малооблачно, снег',
  'overcast-and-snow': 'Снегопад',
  'cloudy-and-light-snow': 'Облачно, небольшой снег',
  'overcast-and-light-snow': 'Пасмурно, небольшой снег',
  'cloudy-and-snow': 'Облачно, снег',
}

const WIND_DIR_RU: Record<string, string> = {
  n: 'С',
  ne: 'СВ',
  e: 'В',
  se: 'ЮВ',
  s: 'Ю',
  sw: 'ЮЗ',
  w: 'З',
  nw: 'СЗ',
  c: 'штиль',
}

function weatherLabel(raw: string | undefined, map: Record<string, string>) {
  if (!raw) return '—'
  const key = raw.trim().toLowerCase()
  return map[key] ?? raw
}

function weatherConditionLabel(raw?: string) {
  if (!raw) return '—'
  const key = raw.trim().toLowerCase().replace(/_/g, '-')
  return YA_CONDITION_RU[key] ?? HA_CONDITION_RU[raw.trim().toLowerCase()] ?? HA_CONDITION_RU[key] ?? raw
}

function forecastCondition(item?: Record<string, unknown>) {
  if (!item) return undefined
  const native = item.yandex_condition ?? item.native_condition
  if (typeof native === 'string' && native.trim()) return native
  if (typeof item.condition === 'string' && item.condition.trim()) return item.condition
  return undefined
}

function formatWind(speed?: SensorState, direction?: string) {
  const speedText = formatValue(speed)
  if (speedText === '—') return direction && direction !== '—' ? direction : '—'
  if (!direction || direction === '—') return speedText
  return `${speedText}, ${direction}`
}

function formatDateTimeLocal(sensor?: SensorState) {
  if (!sensor?.value) return '—'
  const date = new Date(sensor.value)
  if (Number.isNaN(date.getTime())) return sensor.value
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function parseForecast(raw?: string): Array<Record<string, unknown>> {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : []
  } catch {
    return []
  }
}

function StreetClimateStrip({
  snapshot,
  leftSlot,
  beforeWeatherSlot,
}: {
  snapshot: Snapshot | null
  leftSlot?: ReactNode
  beforeWeatherSlot?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const sensors = snapshot?.sensors
  const yandexCondition = sensors?.['out-yandex-condition']?.value
  const iconUrl = sensors?.['out-icon-url']?.value
  const forecast = parseForecast(sensors?.['out-forecast-json']?.value).slice(0, 6)
  const windDir = weatherLabel(sensors?.['out-wind-direction']?.value, WIND_DIR_RU)
  const nextCondition = forecastCondition(forecast[0])
  const tempText = formatValue(sensors?.['out-temp'])
  const feelsText = formatValue(sensors?.['out-feels-like'])
  const windText = formatWind(sensors?.['out-wind-speed'], windDir)
  const condText = weatherConditionLabel(yandexCondition)

  return (
    <div className="street-strip">
      <div className="street-strip-row">
        {leftSlot ? <div className="street-strip-left">{leftSlot}</div> : null}
        <div className="street-strip-weather">
          {beforeWeatherSlot}
          <button
            type="button"
            className="street-strip-toggle"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <span className="street-strip-icon">
              {iconUrl ? (
                <img className="weather-icon" src={iconUrl} alt="" width={24} height={24} />
              ) : (
                <IconSun />
              )}
            </span>
            <strong className="street-strip-temp">{tempText}</strong>
            {feelsText !== '—' ? (
              <span className="street-strip-part">ощущается {feelsText}</span>
            ) : null}
            {condText !== '—' ? (
              <span className="street-strip-part">· {condText}</span>
            ) : null}
            {windText !== '—' ? (
              <span className="street-strip-part">· ветер {windText}</span>
            ) : null}
            <span className="street-strip-caret" aria-hidden="true">
              {open ? '▴' : '▾'}
            </span>
          </button>
        </div>
      </div>

      {open ? (
        <div className="street-strip-details street-weather">
          <div className="metric-row compact">
            {nextCondition ? (
              <Metric icon={<IconRain />} label="Прогноз" value={weatherConditionLabel(nextCondition)} />
            ) : null}
            <Metric icon={<IconWind />} label="Порывы" value={formatValue(sensors?.['out-wind-gust'])} />
            <Metric
              icon={<IconThermo />}
              label="Мин. прогноз"
              value={formatValue(sensors?.['out-min-forecast-temp'])}
            />
            <Metric icon={<IconSunrise />} label="Восход" value={formatDateTimeLocal(sensors?.['out-sunrise'])} />
            <Metric icon={<IconSunset />} label="Закат" value={formatDateTimeLocal(sensors?.['out-sunset'])} />
            <Metric icon={<IconMoon />} label="Обновлено" value={formatDateTimeLocal(sensors?.['out-updated-at'])} />
          </div>
          {forecast.length > 0 ? (
            <div className="forecast-list">
              <p className="forecast-title">Прогноз</p>
              {forecast.map((item, index) => {
                const when = typeof item.datetime === 'string' ? item.datetime : ''
                const temp =
                  item.temperature ?? item.native_temperature ?? item.temp ?? '—'
                const cond = forecastCondition(item)
                const label = when
                  ? new Date(when).toLocaleString('ru-RU', {
                      weekday: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : `#${index + 1}`
                return (
                  <div key={`${when}-${index}`} className="forecast-row">
                    <span>{label}</span>
                    <strong>
                      {typeof temp === 'number' ? `${Math.round(temp * 10) / 10} °C` : String(temp)}
                    </strong>
                    <span>{weatherConditionLabel(cond)}</span>
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function Metric({
  icon,
  label,
  value,
  warn,
  alarm,
}: {
  icon: ReactNode
  label: string
  value: string
  warn?: boolean
  alarm?: boolean
}) {
  return (
    <div className={alarm ? 'metric is-alarm' : warn ? 'metric is-warn' : 'metric'}>
      <span className="metric-icon">{icon}</span>
      <span className="metric-label">{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

function PcWolCard({
  snapshot,
  busy,
  onWake,
  onClose,
}: {
  snapshot: Snapshot | null
  busy: boolean
  onWake: () => void
  onClose?: () => void
}) {
  const raw = (snapshot?.sensors['pc-online']?.value ?? '').trim()
  const known = raw !== ''
  const online = known && isActive(raw)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [cooldownUntil, setCooldownUntil] = useState(0)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (cooldownUntil <= Date.now()) {
      return
    }
    const timer = window.setInterval(() => {
      const t = Date.now()
      setNowMs(t)
      if (t >= cooldownUntil) {
        setCooldownUntil(0)
      }
    }, 500)
    return () => window.clearInterval(timer)
  }, [cooldownUntil])

  const remainingSec = !online && cooldownUntil > nowMs ? Math.ceil((cooldownUntil - nowMs) / 1000) : 0
  const waking = remainingSec > 0
  const showConfirm = confirmOpen && !online && !waking

  function handleConfirmWake() {
    setConfirmOpen(false)
    const now = Date.now()
    setNowMs(now)
    setCooldownUntil(now + 15_000)
    onWake()
  }

  return (
    <article className={online ? 'tile pc-wol-card is-on' : 'tile pc-wol-card'}>
      <div className="pc-wol-main">
        <span className={online ? 'tile-icon is-on' : 'tile-icon'}>
          <IconDesktop />
        </span>
        <div className="pc-wol-copy">
          <div className="pc-wol-title-row">
            <h3>Домашний ПК</h3>
            <span
              className={
                online
                  ? 'pc-wol-badge is-online'
                  : waking
                    ? 'pc-wol-badge is-waking'
                    : 'pc-wol-badge'
              }
            >
              {online ? 'В сети' : waking ? 'Запуск…' : known ? 'Выключен' : 'Нет данных'}
            </span>
            {onClose ? (
              <button
                type="button"
                className="lights-sheet-close pc-wol-close"
                aria-label="Закрыть"
                onClick={onClose}
              >
                <IconClose />
              </button>
            ) : null}
          </div>
          <p className="tile-meta">
            {online
              ? 'Компьютер включён и отвечает по локальной сети'
              : waking
                ? `Wake-on-LAN пакет отправлен · ждём запуск (${remainingSec} с)`
                : known
                  ? 'Отправит Magic Packet через Home Assistant (без retain)'
                  : 'Статус появится после синхронизации Home Assistant с MQTT'}
          </p>
        </div>
      </div>

      <div className="pc-wol-actions">
        {showConfirm ? (
          <>
            <button
              type="button"
              className="companion-btn is-primary"
              disabled={busy}
              onClick={handleConfirmWake}
            >
              Да, включить
            </button>
            <button
              type="button"
              className="companion-btn"
              disabled={busy}
              onClick={() => setConfirmOpen(false)}
            >
              Отмена
            </button>
          </>
        ) : (
          <button
            type="button"
            className={online || waking ? 'companion-btn' : 'companion-btn is-primary'}
            disabled={busy || online || waking}
            onClick={() => setConfirmOpen(true)}
          >
            {online ? 'ПК в сети' : waking ? `Отправлено (${remainingSec} с)` : 'Включить ПК'}
          </button>
        )}
      </div>
    </article>
  )
}

function SystemPage({
  tab,
  onTab,
  snapshot,
  busy,
  onToggle,
  humidifierRoom,
  onChangeHumidifierRoom,
  cycleState,
  cycleBusy,
  onToggleCycleVisible,
  onOpenCycleModal,
  taskTopics,
  isGuest,
  onTaskTopicsChanged,
  onTasksRefresh,
  onAuthExpired,
  onError,
}: {
  tab: SystemTab
  onTab: (tab: SystemTab) => void
  snapshot: Snapshot | null
  busy: Record<string, boolean>
  onToggle: (id: string, next: boolean) => void
  humidifierRoom: HumidifierRoom
  onChangeHumidifierRoom: (next: HumidifierRoom) => void
  cycleState: CycleState | null
  cycleBusy: boolean
  onToggleCycleVisible: (next: boolean) => void
  onOpenCycleModal: () => void
  taskTopics: TaskTopic[]
  isGuest: boolean
  onTaskTopicsChanged: (next: TaskTopic[]) => void
  onTasksRefresh: () => void
  onAuthExpired: () => void
  onError: (msg: string) => void
}) {
  const valveOn = snapshot?.relays['water-valve']?.on ?? false
  const leakMode = snapshot?.relays['leakage-mode']?.on ?? false
  const vOutOn = snapshot?.relays['v-out']?.on ?? false
  const gasThreshold = isActive(snapshot?.sensors['gas-threshold']?.value)
  const gasFault = isActive(snapshot?.sensors['gas-fault']?.value)
  const [openDoc, setOpenDoc] = useState<'automation' | 'scenarios' | null>(null)

  useEffect(() => {
    if (!openDoc) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenDoc(null)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [openDoc])
  const leaks = useMemo(
    () => [
      { id: 'leak-bath', label: 'Протечка ванная, беспроводной' },
      { id: 'leak-kitchen', label: 'Протечка кухня, беспроводной' },
      { id: 'leak-kitchen-wired', label: 'Протечка кухня, проводной' },
      { id: 'leak-bath-wired', label: 'Протечка ванная, проводной' },
    ],
    [],
  )

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Система</p>
          <h1>Контроллер</h1>
        </div>
      </header>

      <div className="segmented" role="tablist" aria-label="Разделы системы">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'info'}
          className={tab === 'info' ? 'is-active' : undefined}
          onClick={() => onTab('info')}
        >
          Системная информация
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'settings'}
          className={tab === 'settings' ? 'is-active' : undefined}
          onClick={() => onTab('settings')}
        >
          Настройки
        </button>
      </div>

      {tab === 'info' ? (
        <>
          <section className="block">
            <h2>Вода</h2>
            <div className="dash-grid">
              <article className="tile">
                <span className="tile-icon">
                  <IconMeter />
                </span>
                <span className="tile-label">Счётчик · P1</span>
                <span className="tile-value">{formatValue(snapshot?.sensors['water-volume'])}</span>
              </article>

              <button
                type="button"
                className={valveOn ? 'tile tile-light is-on' : 'tile tile-light'}
                disabled={Boolean(busy['water-valve'])}
                aria-pressed={valveOn}
                onClick={() => onToggle('water-valve', !valveOn)}
              >
                <span className="tile-label">Кран подачи воды</span>
                <span className={valveOn ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconValve />
                </span>
                <span className="tile-state">{valveOn ? 'закрыт' : 'открыт'}</span>
              </button>
            </div>
          </section>

          <section className={leakMode ? 'block leak-block is-alarm' : 'block leak-block'}>
            <h2>Протечки</h2>
            <div className="dash-grid">
              {leaks.map((leak) => {
                const raw = snapshot?.sensors[leak.id]?.value
                const known = raw !== undefined && raw !== ''
                const alarm = known && isActive(raw)
                return (
                  <article key={leak.id} className={alarm ? 'tile tile-alarm' : 'tile'}>
                    <span className="tile-icon">
                      <IconLeak />
                    </span>
                    <span className="tile-label">{leak.label}</span>
                    <span className="tile-value">{!known ? '—' : alarm ? 'Протечка' : 'Сухо'}</span>
                  </article>
                )
              })}

              <button
                type="button"
                className="tile"
                disabled={Boolean(busy['leakage-reset'])}
                onClick={() => onToggle('leakage-reset', true)}
              >
                <span className="tile-icon">
                  <IconDrop />
                </span>
                <span className="tile-label">Сброс режима протечки</span>
              </button>
            </div>
            <p className="block-foot">Режим протечки: {leakMode ? 'вкл' : 'выкл'}</p>
          </section>

          <section className={gasThreshold ? 'block leak-block is-alarm' : 'block leak-block'}>
            <h2>Газ</h2>
            <div className="dash-grid">
              <article className="tile">
                <span className="tile-icon">
                  <IconGas />
                </span>
                <span className="tile-label">Угарный газ CO</span>
                <span className="tile-value">{formatValue(snapshot?.sensors['gas-co'])}</span>
              </article>
              <article className="tile">
                <span className="tile-icon">
                  <IconGas />
                </span>
                <span className="tile-label">Метан CH</span>
                <span className="tile-value">{formatValue(snapshot?.sensors['gas-ch'])}</span>
              </article>
              <article className={gasThreshold ? 'tile tile-alarm' : 'tile'}>
                <span className="tile-icon">
                  <IconGas />
                </span>
                <span className="tile-label">Порог превышен</span>
                <span className="tile-value">{formatFlag(snapshot?.sensors['gas-threshold'])}</span>
              </article>
              <article className={gasFault ? 'tile tile-alarm' : 'tile'}>
                <span className="tile-icon">
                  <IconGas />
                </span>
                <span className="tile-label">Неисправность</span>
                <span className="tile-value">{formatYesNo(snapshot?.sensors['gas-fault'])}</span>
              </article>
            </div>
          </section>

          <section className="block">
            <h2>Питание</h2>
            <div className="power-grid">
              <article className="tile tile-room">
                <div className="room-head">
                  <span className="tile-icon">
                    <IconBattery />
                  </span>
                  <h3>Батарея</h3>
                </div>
                <div className="metric-row">
                  <Metric
                    icon={<IconBattery />}
                    label="Уровень заряда"
                    value={formatValue(snapshot?.sensors['battery-pct'])}
                  />
                  <Metric
                    icon={<IconBolt />}
                    label="Напряжение"
                    value={formatValue(snapshot?.sensors['battery-voltage'])}
                  />
                  <Metric
                    icon={<IconPlug />}
                    label="Зарядка"
                    value={formatFlag(snapshot?.sensors['battery-charging'])}
                  />
                </div>
                <div className="metric-row compact">
                  <Metric
                    icon={<IconBattery />}
                    label="Работа от батареи"
                    value={formatFlag(snapshot?.sensors['power-on-battery'])}
                  />
                </div>
              </article>

              <article className="tile">
                <span className="tile-icon">
                  <IconPlug />
                </span>
                <span className="tile-label">Входное напряжение</span>
                <span className="tile-value">{formatValue(snapshot?.sensors['power-vin'])}</span>
              </article>

              <button
                type="button"
                className={vOutOn ? 'tile tile-light is-on' : 'tile tile-light'}
                disabled={Boolean(busy['v-out'])}
                aria-pressed={vOutOn}
                onClick={() => onToggle('v-out', !vOutOn)}
              >
                <span className="tile-label">Выходное напряжение</span>
                <span className={vOutOn ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconBolt />
                </span>
                <span className="tile-state">{vOutOn ? 'on' : 'off'}</span>
              </button>
            </div>
          </section>

          <section className="block">
            <h2>Батареи Zigbee</h2>
            <div className="zigbee-battery-grid">
              {ZIGBEE_BATTERIES.map((dev) => {
                const sensor = snapshot?.sensors[dev.id]
                const rawVal = sensor?.value?.trim() ?? ''
                const pct = rawVal !== '' ? Number(rawVal) : NaN
                const known = Number.isFinite(pct)
                const clampedPct = known ? Math.max(0, Math.min(100, pct)) : 0
                const levelClass = !known
                  ? ''
                  : clampedPct <= 15
                    ? ' is-alarm'
                    : clampedPct <= 30
                      ? ' is-warn'
                      : ''
                return (
                  <article key={dev.id} className={`tile zb-bat-tile${levelClass}`}>
                    <div className="zb-bat-top">
                      <span className="zb-bat-name">{dev.label}</span>
                      <strong className="zb-bat-pct">{known ? `${Math.round(clampedPct)} %` : '—'}</strong>
                    </div>
                    <div className="zb-bat-bar" aria-hidden="true">
                      <span className="zb-bat-fill" style={{ width: `${clampedPct}%` }} />
                    </div>
                  </article>
                )
              })}
            </div>
          </section>
        </>
      ) : (
        <>
        <section className="block">
          <h2>Компьютер</h2>
          <PcWolCard
            snapshot={snapshot}
            busy={Boolean(busy['pc-wake'])}
            onWake={() => onToggle('pc-wake', true)}
          />
        </section>

        <section className="block">
          <h2>Увлажнитель</h2>
          <article className="tile room-picker-card">
            <div className="room-picker-head">
              <span className="tile-icon">
                <IconDrop />
              </span>
              <div>
                <h3>Карточка комнаты</h3>
                <p className="tile-meta">
                  Выберите, в какой карточке климата показывать увлажнитель (синхронизируется между устройствами)
                </p>
              </div>
            </div>
            <div className="room-picker-chips" role="group" aria-label="Комната увлажнителя">
              {HUMIDIFIER_ROOMS.map((room) => {
                const active = humidifierRoom === room.id
                return (
                  <button
                    key={room.id}
                    type="button"
                    className={active ? 'task-topic-chip is-active' : 'task-topic-chip'}
                    aria-pressed={active}
                    onClick={() => onChangeHumidifierRoom(room.id)}
                  >
                    {room.label}
                  </button>
                )
              })}
            </div>
          </article>
        </section>

        {!isGuest ? (
          <section className="block">
            <h2>Цикл</h2>
            <CycleSettingsCard
              state={cycleState}
              busy={cycleBusy}
              onToggleVisible={onToggleCycleVisible}
              onOpenModal={onOpenCycleModal}
            />
          </section>
        ) : null}

        <section className="block">
          <h2>Темы дел</h2>
          <TaskTopicsSettingsCard
            topics={taskTopics}
            isGuest={isGuest}
            onTopicsChanged={onTaskTopicsChanged}
            onTasksRefresh={onTasksRefresh}
            onAuthExpired={onAuthExpired}
            onError={onError}
          />
        </section>

        <section className="block">
          <h2>Автоматизация</h2>
          <div className="manuals-grid">
            <article className="tile manual-card">
              <div className="manual-head">
                <span className="tile-icon">
                  <IconNote />
                </span>
                <div>
                  <h3>Алгоритмы автоматизации</h3>
                  <p className="manual-model">AUTOMATION.md</p>
                </div>
              </div>
              <p className="manual-desc">
                Статусы дома (Home / Ночь / Away), охрана, пороги CO₂, тёплые полы и напоминание о мусоре.
              </p>
              <button
                type="button"
                className="manual-link manual-link-btn"
                onClick={() => setOpenDoc('automation')}
              >
                Открыть описание ›
              </button>
            </article>

            <article className="tile manual-card">
              <div className="manual-head">
                <span className="tile-icon">
                  <IconSparkles />
                </span>
                <div>
                  <h3>Сценарии и выключатели</h3>
                  <p className="manual-model">SCENARIOS.md</p>
                </div>
              </div>
              <p className="manual-desc">
                Полный справочник всех выключателей, нажатий, сцен («Проветрить», «С наступающим») и зуммера.
              </p>
              <button
                type="button"
                className="manual-link manual-link-btn"
                onClick={() => setOpenDoc('scenarios')}
              >
                Открыть справочник ›
              </button>
            </article>
          </div>
        </section>

        <section className="block">
          <h2>Инструкции</h2>
          <div className="manuals-grid">
            <article className="tile manual-card">
              <div className="manual-head">
                <span className="tile-icon">
                  <IconFloor />
                </span>
                <div>
                  <h3>Тёплые полы</h3>
                  <p className="manual-model">Moes BHT-002 / BHT-006</p>
                </div>
              </div>
              <p className="manual-desc">Стена в ванной, пол в ванной и пол в коридоре.</p>
              <a
                className="manual-link"
                href="https://items-attachments.s1.citilink.ru/2048738/686fd91cc5917.pdf"
                target="_blank"
                rel="noreferrer"
              >
                Руководство (PDF) ›
              </a>
            </article>

            <article className="tile manual-card">
              <div className="manual-head">
                <span className="tile-icon">
                  <IconRadiator />
                </span>
                <div>
                  <h3>Термостатические клапаны</h3>
                  <p className="manual-model">SONOFF TRVZB</p>
                </div>
              </div>
              <p className="manual-desc">
                Спальня, детская и кухня. Защита от детей: удержать кнопку 3 с. Сопряжение Zigbee: в «OF» удержать 3 с.
              </p>
              <a
                className="manual-link"
                href="https://sonoff.tech/en-us/blogs/news/master-your-sonoff-thermostatic-radiator-valve-user-guide-faq"
                target="_blank"
                rel="noreferrer"
              >
                Руководство SONOFF ›
              </a>
            </article>

            <article className="tile manual-card">
              <div className="manual-head">
                <span className="tile-icon">
                  <IconFan />
                </span>
                <div>
                  <h3>Приточки</h3>
                  <p className="manual-model">Ballu ASP-100</p>
                </div>
              </div>
              <p className="manual-desc">Детская и спальня. Локально через HA, Алиса — через Hommyn.</p>
              <a
                className="manual-link"
                href="https://vozduhvdome.su/storage/app/media/uploaded-files/Ballu_ONEAIR%20ASP-100_Manual.pdf"
                target="_blank"
                rel="noreferrer"
              >
                Руководство (PDF) ›
              </a>
            </article>
          </div>
        </section>
        <section className="block">
          <h2>Топики MQTT</h2>
          <details className="tile topics-spoiler">
            <summary className="topics-spoiler-summary">
              <span>Каналы, которые использует интерфейс ({MQTT_TOPIC_GROUPS.length} групп)</span>
              <span className="topics-spoiler-hint">Показать / скрыть</span>
            </summary>
            <div className="topics-spoiler-body">
              {MQTT_TOPIC_GROUPS.map((group) => (
                <div key={group.title} className="topic-group">
                  <h3>{group.title}</h3>
                  <ul className="topic-list">
                    {group.items.map((item) => (
                      <li key={item.topic}>
                        <span className="topic-label">{item.label}</span>
                        <code className="topic-path">{item.topic}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        </section>
        {openDoc ? (
          <div className="modal-scrim" role="presentation" onClick={() => setOpenDoc(null)}>
            <div
              className="doc-modal-panel"
              role="dialog"
              aria-modal="true"
              aria-label={openDoc === 'automation' ? 'Алгоритмы автоматизации' : 'Сценарии и выключатели'}
              onClick={(event) => event.stopPropagation()}
            >
              <article className="tile doc-modal">
                <header className="room-head floors-head doc-modal-head">
                  <span className="tile-icon is-on">
                    {openDoc === 'automation' ? <IconNote /> : <IconSparkles />}
                  </span>
                  <div className="doc-modal-title">
                    <h3>{openDoc === 'automation' ? 'Автоматизация' : 'Сценарии и выключатели'}</h3>
                    <p className="tile-meta">
                      {openDoc === 'automation' ? 'AUTOMATION.md' : 'SCENARIOS.md'}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="lights-sheet-close"
                    aria-label="Закрыть"
                    onClick={() => setOpenDoc(null)}
                  >
                    <IconClose />
                  </button>
                </header>
                <div className="doc-modal-body">
                  <MarkdownView
                    markdown={openDoc === 'automation' ? __AUTOMATION_DOC__ : __SCENARIOS_DOC__}
                  />
                </div>
              </article>
            </div>
          </div>
        ) : null}
        </>
      )}
    </div>
  )
}

export default App
