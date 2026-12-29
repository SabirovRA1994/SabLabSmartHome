export const COMMAND_API = ''

export type RelayState = { id: string; topic: string; value: string; on: boolean }
export type SensorState = { id: string; topic: string; value: string; unit: string }
export type Snapshot = {
  relays: Record<string, RelayState>
  sensors: Record<string, SensorState>
}
export type AuthUser = { login: string; displayName: string; role: string }

export class AuthRequiredError extends Error {
  constructor() {
    super('Сессия истекла — войдите снова')
    this.name = 'AuthRequiredError'
  }
}

function jsonErrorCode(body: string): string | undefined {
  try {
    const data = JSON.parse(body) as { error?: string }
    return typeof data.error === 'string' ? data.error : undefined
  } catch {
    return undefined
  }
}

function bodySnippet(body: string): string {
  return body
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)
}

/** Короткий текст для экрана входа и тостов: пароль vs CORS vs отвал API. */
export function explainApiFailure(
  status: number,
  body = '',
  kind: 'login' | 'session' | 'api' = 'api',
): string {
  const code = jsonErrorCode(body)
  const text = bodySnippet(body)

  if (status === 429 || code === 'too_many_attempts') {
    return 'Слишком много попыток входа. Подождите пару минут.'
  }
  if (kind === 'login' && (status === 401 || code === 'invalid_credentials')) {
    return 'Неверный логин или пароль'
  }
  if (kind !== 'login' && (status === 401 || code === 'unauthorized')) {
    return 'Сессия истекла — войдите снова'
  }
  if (status === 403 && code === 'guest_read_only') {
    return 'Гостевой режим: команды в дом отключены'
  }
  if (status === 403 && /cors/i.test(body)) {
    return 'Домен не разрешён (CORS). Это не пароль — пересоберите Command API.'
  }
  if (status === 403) {
    return 'Доступ запрещён (не пароль). Часто CORS или фильтр Cloudflare.'
  }
  if (status === 502 || status === 503 || status === 504 || /bad gateway/i.test(body)) {
    return 'Command API не отвечает. Контейнер или прокси (Caddy/nginx).'
  }
  if (status === 530 || /1033/.test(body)) {
    return 'Туннель Cloudflare недоступен (530/1033).'
  }
  if (status === 404) {
    return 'API не найден (404). Проверьте прокси /api.'
  }
  if (status === 400 && code) {
    return code
  }
  if (!status) {
    return 'Нет связи с сервером'
  }
  return text ? `Сервер ответил ${status}: ${text}` : `Сервер ответил ${status}`
}

function isAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('name' in err)) {
    return false
  }
  const name = (err as { name?: unknown }).name
  return name === 'AbortError' || name === 'TimeoutError'
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  if (init.signal || typeof AbortController === 'undefined') {
    return fetch(url, init)
  }
  const controller = new AbortController()
  let timedOut = false
  const timer = window.setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (err) {
    if (timedOut || isAbortError(err)) {
      const timeoutErr = new Error('Timeout')
      timeoutErr.name = 'TimeoutError'
      throw timeoutErr
    }
    throw err
  } finally {
    window.clearTimeout(timer)
  }
}

async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetchWithTimeout(
      `${COMMAND_API}${path}`,
      {
        credentials: 'include',
        ...init,
      },
      10_000,
    )
  } catch (err) {
    if (isAbortError(err)) {
      throw new Error('Сервер не ответил за 10 секунд. Проверьте API или сеть.')
    }
    throw new Error('Нет связи с сервером (сеть, DNS или хост выключен)')
  }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  const res = await apiFetch(path, init)
  if (res.status === 401) {
    throw new AuthRequiredError()
  }
  return res
}

export async function fetchMe(): Promise<AuthUser | null> {
  const res = await apiFetch('/api/v1/auth/me')
  const body = await res.text()
  if (res.status === 401) {
    return null
  }
  if (res.status === 403 && !/cors/i.test(body)) {
    return null
  }
  if (!res.ok) {
    throw new Error(explainApiFailure(res.status, body, 'session'))
  }
  return JSON.parse(body) as AuthUser
}

export async function login(loginName: string, password: string): Promise<AuthUser> {
  const res = await apiFetch('/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: loginName, password }),
  })
  const body = await res.text()
  if (!res.ok) {
    throw new Error(explainApiFailure(res.status, body, 'login'))
  }
  return JSON.parse(body) as AuthUser
}

export async function logout(): Promise<void> {
  await apiFetch('/api/v1/auth/logout', { method: 'POST' })
}

export async function fetchSnapshot(): Promise<Snapshot> {
  const res = await request(`/api/v1/snapshot`)
  const body = await res.text()
  if (!res.ok) {
    throw new Error(explainApiFailure(res.status, body, 'api'))
  }
  return JSON.parse(body) as Snapshot
}

export async function setRelay(id: string, on: boolean): Promise<void> {
  const action = on ? 'on' : 'off'
  const res = await request(`/api/v1/relays/${id}/${action}`, { method: 'POST' })
  const body = await res.text()
  if (!res.ok) {
    throw new Error(explainApiFailure(res.status, body, 'api'))
  }
}

export async function setSensorValue(id: string, value: string): Promise<void> {
  const res = await request(`/api/v1/sensors/${id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value }),
  })
  const body = await res.text()
  if (!res.ok) {
    throw new Error(explainApiFailure(res.status, body, 'api'))
  }
}

export function formatValue(sensor?: SensorState, fallback = '—') {
  if (!sensor || sensor.value === '') {
    return fallback
  }
  const numeric = Number(sensor.value)
  const shown = Number.isFinite(numeric)
    ? String(Math.round(numeric * 10) / 10)
    : sensor.value
  return sensor.unit ? `${shown} ${sensor.unit}` : shown
}

export function isActive(value?: string) {
  if (!value) {
    return false
  }
  const normalized = value.trim().toLowerCase()
  return (
    normalized === '1' ||
    normalized === 'true' ||
    normalized === 'on' ||
    normalized === 'heat'
  )
}

export function formatFlag(sensor?: SensorState, fallback = '—') {
  if (!sensor || sensor.value === '') {
    return fallback
  }
  return isActive(sensor.value) ? 'Вкл' : 'Выкл'
}

export function formatYesNo(sensor?: SensorState, fallback = '—') {
  if (!sensor || sensor.value === '') {
    return fallback
  }
  return isActive(sensor.value) ? 'Да' : 'Нет'
}

export type FamilyUser = {
  id: number
  code: string
  displayName: string
  telegramUserId: number | null
}

export type ShoppingCategory = 'groceries' | 'clothes' | 'attention'

export type ShoppingListHeader = {
  id: number
  title: string
  category: ShoppingCategory
  status: 'active' | 'closed'
  createdAt: string
  closedAt: string | null
  totalCount: number
  boughtCount: number
  remainingCount: number
}

export type ShoppingItem = {
  id: number
  listId: number
  category: ShoppingCategory
  title: string
  quantity: string
  bought: boolean
  addedBy: string
  addedByUserId: number | null
  source: string
  createdAt: string
  boughtAt: string | null
}

export type ActiveShoppingResponse = {
  list: ShoppingListHeader
  items: ShoppingItem[]
  closedListsCount: number
}

export type ShoppingOverview = Record<ShoppingCategory, ActiveShoppingResponse>

export type CloseListResponse = {
  closedList: ShoppingListHeader
  activeList: ShoppingListHeader
  items: ShoppingItem[]
  carriedCount: number
}

export type TrashEvent = {
  id: number
  eventType: string
  note: string
  actor: string
  source: string
  createdAt: string
}

export type TrashStatus = {
  needed: boolean
  note: string
  updatedBy: string
  source: string
  updatedAt: string
  lastRemindedAt: string | null
  doorOpen: boolean
  alertActive: boolean
  recentEvents: TrashEvent[]
}

export type IdeaNote = {
  id: number
  title: string
  rawText: string
  transcript: string
  markdownBody: string
  tags: string
  sourceType: string
  status: 'inbox' | 'processed' | 'archived'
  author: string
  telegramMessageId: number | null
  createdAt: string
  processedAt: string | null
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await request(path, init)
  const body = await res.text()
  if (!res.ok) {
    throw new Error(explainApiFailure(res.status, body, 'api'))
  }
  return body ? (JSON.parse(body) as T) : (undefined as T)
}

export function fetchUsers(): Promise<FamilyUser[]> {
  return requestJson<FamilyUser[]>('/api/v1/users')
}

export function fetchActiveShopping(
  category: ShoppingCategory = 'groceries',
): Promise<ActiveShoppingResponse> {
  return requestJson<ActiveShoppingResponse>(`/api/v1/shopping/active?category=${category}`)
}

export function fetchShoppingOverview(): Promise<ShoppingOverview> {
  return requestJson<ShoppingOverview>('/api/v1/shopping/overview')
}

export function fetchShoppingLists(
  category?: ShoppingCategory,
  limit = 30,
): Promise<ShoppingListHeader[]> {
  const qs = category ? `category=${category}&limit=${limit}` : `limit=${limit}`
  return requestJson<ShoppingListHeader[]>(`/api/v1/shopping/lists?${qs}`)
}

export function fetchShoppingList(id: number): Promise<ActiveShoppingResponse> {
  return requestJson<ActiveShoppingResponse>(`/api/v1/shopping/lists/${id}`)
}

export function addShoppingItems(
  items: { title: string; quantity?: string; category?: ShoppingCategory }[],
  addedByUserId?: number,
  category: ShoppingCategory = 'groceries',
): Promise<{
  created: ShoppingItem[]
  active: ActiveShoppingResponse
  overview: ShoppingOverview
}> {
  return requestJson<{
    created: ShoppingItem[]
    active: ActiveShoppingResponse
    overview: ShoppingOverview
  }>('/api/v1/shopping/items', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items, addedByUserId, category }),
  })
}

export function toggleShoppingItem(id: number, bought?: boolean): Promise<ShoppingItem> {
  return requestJson<ShoppingItem>(`/api/v1/shopping/items/${id}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: bought === undefined ? '{}' : JSON.stringify({ bought }),
  })
}

export function moveShoppingItem(id: number, category: ShoppingCategory): Promise<ShoppingItem> {
  return requestJson<ShoppingItem>(`/api/v1/shopping/items/${id}/move`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category }),
  })
}

export function updateShoppingItem(
  id: number,
  title: string,
  quantity: string,
): Promise<ShoppingItem> {
  return requestJson<ShoppingItem>(`/api/v1/shopping/items/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, quantity }),
  })
}

export async function deleteShoppingItem(id: number): Promise<void> {
  await requestJson<void>(`/api/v1/shopping/items/${id}`, { method: 'DELETE' })
}

export function closeShoppingList(
  carryOverUnbought: boolean,
  nextTitle?: string,
  category: ShoppingCategory = 'groceries',
): Promise<CloseListResponse> {
  return requestJson<CloseListResponse>('/api/v1/shopping/lists/close', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category,
      carryOverUnbought,
      nextTitle: nextTitle?.trim() || undefined,
    }),
  })
}

export function copyShoppingListToActive(
  id: number,
): Promise<{ added: ShoppingItem[]; overview: ShoppingOverview }> {
  return requestJson<{ added: ShoppingItem[]; overview: ShoppingOverview }>(
    `/api/v1/shopping/lists/${id}/copy-to-active`,
    { method: 'POST' },
  )
}

export function fetchTrashStatus(): Promise<TrashStatus> {
  return requestJson<TrashStatus>('/api/v1/trash')
}

export function setTrashNeeded(
  needed: boolean,
  note?: string,
  actorUserId?: number,
): Promise<TrashStatus> {
  return requestJson<TrashStatus>('/api/v1/trash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ needed, note: note ?? '', actorUserId }),
  })
}

export function triggerTrashTestAlert(): Promise<TrashStatus> {
  return requestJson<TrashStatus>('/api/v1/trash/test-alert', { method: 'POST' })
}

export function fetchNotes(status = 'all', q = ''): Promise<IdeaNote[]> {
  const params = new URLSearchParams()
  if (status && status !== 'all') {
    params.set('status', status)
  }
  if (q.trim()) {
    params.set('q', q.trim())
  }
  const qs = params.toString()
  return requestJson<IdeaNote[]>(`/api/v1/notes${qs ? `?${qs}` : ''}`)
}

export function createNote(
  rawText: string,
  title = '',
  authorUserId?: number,
): Promise<IdeaNote> {
  return requestJson<IdeaNote>('/api/v1/notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawText, title, authorUserId, sourceType: 'panel' }),
  })
}

export function updateNote(id: number, title: string, rawText: string): Promise<IdeaNote> {
  return requestJson<IdeaNote>(`/api/v1/notes/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title, rawText }),
  })
}

export function updateNoteStatus(
  id: number,
  status: 'inbox' | 'processed' | 'archived',
): Promise<IdeaNote> {
  return requestJson<IdeaNote>(`/api/v1/notes/${id}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  })
}

export async function deleteNote(id: number): Promise<void> {
  await requestJson<void>(`/api/v1/notes/${id}`, { method: 'DELETE' })
}

export type TaskTopic = {
  id: number
  name: string
  sortOrder: number
  createdAt: string | null
}

export type HouseholdTask = {
  id: number
  title: string
  done: boolean
  createdBy: string
  createdByUserId: number | null
  source: string
  dueDate: string | null
  topicId: number | null
  topicName: string | null
  createdAt: string | null
  doneAt: string | null
}

export function fetchTaskTopics(): Promise<TaskTopic[]> {
  return requestJson<TaskTopic[]>('/api/v1/tasks/topics')
}

export function createTaskTopic(name: string): Promise<TaskTopic> {
  return requestJson<TaskTopic>('/api/v1/tasks/topics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export function renameTaskTopic(id: number, name: string): Promise<TaskTopic> {
  return requestJson<TaskTopic>(`/api/v1/tasks/topics/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
}

export async function deleteTaskTopic(id: number): Promise<void> {
  await requestJson<void>(`/api/v1/tasks/topics/${id}`, { method: 'DELETE' })
}

export function fetchTasks(limit = 100): Promise<HouseholdTask[]> {
  return requestJson<HouseholdTask[]>(`/api/v1/tasks?limit=${limit}`)
}

export function createTask(
  title: string,
  createdByUserId?: number,
  dueDate?: string | null,
  topicId?: number | null,
): Promise<HouseholdTask> {
  return requestJson<HouseholdTask>('/api/v1/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      createdByUserId,
      source: 'panel',
      dueDate: dueDate || null,
      topicId: topicId ?? null,
    }),
  })
}

export function updateTask(
  id: number,
  title: string,
  dueDate?: string | null,
  updateDueDate = false,
  topicId?: number | null,
  updateTopic = false,
): Promise<HouseholdTask> {
  return requestJson<HouseholdTask>(`/api/v1/tasks/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title,
      dueDate: updateDueDate ? dueDate || null : undefined,
      updateDueDate,
      topicId: updateTopic ? (topicId ?? null) : undefined,
      updateTopic,
    }),
  })
}

export function updateTaskDueDate(id: number, dueDate: string | null): Promise<HouseholdTask> {
  return requestJson<HouseholdTask>(`/api/v1/tasks/${id}/due-date`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dueDate: dueDate || null }),
  })
}

export function toggleTask(id: number, done?: boolean): Promise<HouseholdTask> {
  return requestJson<HouseholdTask>(`/api/v1/tasks/${id}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(done === undefined ? {} : { done }),
  })
}

export async function deleteTask(id: number): Promise<void> {
  await requestJson<void>(`/api/v1/tasks/${id}`, { method: 'DELETE' })
}

export function clearDoneTasks(scope?: 'undated' | 'dated'): Promise<{ deleted: number }> {
  const qs = scope ? `?scope=${encodeURIComponent(scope)}` : ''
  return requestJson<{ deleted: number }>(`/api/v1/tasks/clear-done${qs}`, { method: 'POST' })
}

export type VacuumScheduleKind = 'recurring' | 'once'

export type VacuumSchedule = {
  id: number
  enabled: boolean
  kind: VacuumScheduleKind
  timeOfDay: string
  days: number[]
  runDate: string | null
  label: string
  createdBy: string
  source: string
  lastRunAt: string | null
  lastRunStatus: string
  lastRunDetail: string
  createdAt: string | null
}

export type CreateVacuumScheduleInput = {
  kind?: VacuumScheduleKind
  timeOfDay?: string
  days?: number[]
  runDate?: string | null
  delayMinutes?: number
  label?: string
  enabled?: boolean
  createdByUserId?: number
}

export function fetchVacuumSchedules(): Promise<VacuumSchedule[]> {
  return requestJson<VacuumSchedule[]>('/api/v1/vacuum/schedules')
}

export function createVacuumSchedule(input: CreateVacuumScheduleInput): Promise<VacuumSchedule> {
  return requestJson<VacuumSchedule>('/api/v1/vacuum/schedules', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...input,
      source: 'panel',
    }),
  })
}

export function toggleVacuumSchedule(id: number, enabled?: boolean): Promise<VacuumSchedule> {
  return requestJson<VacuumSchedule>(`/api/v1/vacuum/schedules/${id}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(enabled === undefined ? {} : { enabled }),
  })
}

export async function deleteVacuumSchedule(id: number): Promise<void> {
  await requestJson<void>(`/api/v1/vacuum/schedules/${id}`, { method: 'DELETE' })
}

export type HumidifierRoom = 'bed' | 'liv' | 'kitchen' | 'bath' | 'separate'

export function fetchUiSettings(): Promise<Record<string, string>> {
  return requestJson<Record<string, string>>('/api/v1/settings/ui')
}

export function updateUiSetting(key: string, value: string): Promise<Record<string, string>> {
  return requestJson<Record<string, string>>(`/api/v1/settings/ui/${encodeURIComponent(key)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ value }),
  })
}

export type CycleColor = 'orange' | 'green' | 'blue' | 'red' | 'none'

export type CycleEntry = {
  id: number
  startDate: string
  lengthDays: number | null
}

export type CycleState = {
  cycleLengthDays: number
  indicatorVisible: boolean
  today: string
  lastStartDate: string | null
  autoRolled: boolean
  dayOfCycle: number | null
  weekNumber: number | null
  color: CycleColor
  nextExpectedDate: string | null
  upcomingDates: string[]
  overdueDays: number
  averageLengthDays: number | null
  entries: CycleEntry[]
}

export function fetchCycleState(): Promise<CycleState> {
  return requestJson<CycleState>('/api/v1/cycle')
}

export function addCycleEntry(startDate?: string): Promise<CycleState> {
  return requestJson<CycleState>('/api/v1/cycle/current-start', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(startDate ? { startDate } : {}),
  })
}

export function deleteCycleEntry(id: number): Promise<CycleState> {
  return requestJson<CycleState>(`/api/v1/cycle/entries/${id}`, {
    method: 'DELETE',
  })
}

export function updateCycleSettings(input: {
  cycleLengthDays?: number
  indicatorVisible?: boolean
}): Promise<CycleState> {
  return requestJson<CycleState>('/api/v1/cycle/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export type VoiceTimings = {
  sttMs?: number
  llmMs?: number
  execMs?: number
  totalMs?: number
}

export type VoiceCommandResult = {
  transcript: string
  summary: string[]
  actions?: Array<Record<string, unknown>>
  hasHardware?: boolean
  message?: string
  timings?: VoiceTimings
}

export async function sendVoiceAudio(
  audio: Blob,
  filename: string,
  topicHint: string,
  actorUserId?: number,
): Promise<VoiceCommandResult> {
  const params = new URLSearchParams({ filename, topicHint })
  if (actorUserId) {
    params.set('actorUserId', String(actorUserId))
  }
  let res: Response
  try {
    res = await fetchWithTimeout(
      `${COMMAND_API}/api/v1/voice?${params.toString()}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': audio.type || 'application/octet-stream' },
        body: audio,
      },
      75_000,
    )
  } catch (err) {
    if (isAbortError(err)) {
      throw new Error('Голосовой сервис не успел ответить (таймаут)')
    }
    throw new Error('Нет связи с сервером')
  }
  if (res.status === 401) {
    throw new AuthRequiredError()
  }
  const body = await res.text()
  if (!res.ok) {
    try {
      const parsed = JSON.parse(body) as { error?: string }
      if (parsed.error) {
        throw new Error(parsed.error)
      }
    } catch (e) {
      if (e instanceof Error && e.message && !body.startsWith('{')) {
        throw e
      }
      if (e instanceof Error && body.includes('"error"')) {
        throw e
      }
    }
    throw new Error(explainApiFailure(res.status, body, 'api'))
  }
  return JSON.parse(body) as VoiceCommandResult
}
