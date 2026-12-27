import type {
  ActiveShoppingResponse,
  FamilyUser,
  HouseholdTask,
  IdeaNote,
  RelayState,
  SensorState,
  ShoppingCategory,
  ShoppingItem,
  ShoppingListHeader,
  ShoppingOverview,
  Snapshot,
  TaskTopic,
  TrashStatus,
  VacuumSchedule,
} from './api'

export type GuestOverrides = {
  relays: Record<string, RelayState>
  sensors: Record<string, SensorState>
}

export function createEmptyGuestOverrides(): GuestOverrides {
  return { relays: {}, sensors: {} }
}

export function hasGuestOverrides(overrides: GuestOverrides): boolean {
  return Object.keys(overrides.relays).length > 0 || Object.keys(overrides.sensors).length > 0
}

export function mergeGuestOverrides(live: Snapshot, overrides: GuestOverrides): Snapshot {
  if (!hasGuestOverrides(overrides)) {
    return live
  }
  return {
    relays: {
      ...live.relays,
      ...overrides.relays,
    },
    sensors: {
      ...live.sensors,
      ...overrides.sensors,
    },
  }
}

export function createGuestUsers(): FamilyUser[] {
  return [
    { id: 1, code: 'guest', displayName: 'Гость', telegramUserId: null },
    { id: 2, code: 'friend', displayName: 'Друг', telegramUserId: null },
  ]
}

function buildShoppingResponse(
  id: number,
  title: string,
  category: ShoppingCategory,
  createdAt: string,
  items: ShoppingItem[],
  closedListsCount: number,
): ActiveShoppingResponse {
  const boughtCount = items.filter((item) => item.bought).length
  const totalCount = items.length
  return {
    list: {
      id,
      title,
      category,
      status: 'active',
      createdAt,
      closedAt: null,
      totalCount,
      boughtCount,
      remainingCount: totalCount - boughtCount,
    },
    items,
    closedListsCount,
  }
}

export function recalculateShoppingResponse(
  response: ActiveShoppingResponse,
  items: ShoppingItem[],
  closedListsCount = response.closedListsCount,
): ActiveShoppingResponse {
  const boughtCount = items.filter((item) => item.bought).length
  const totalCount = items.length
  return {
    list: {
      ...response.list,
      totalCount,
      boughtCount,
      remainingCount: totalCount - boughtCount,
    },
    items,
    closedListsCount,
  }
}

export function createGuestShoppingOverview(): ShoppingOverview {
  const now = new Date().toISOString()
  return {
    groceries: buildShoppingResponse(
      101,
      'Продукты на выходные (демо)',
      'groceries',
      now,
      [
        {
          id: 1001,
          listId: 101,
          category: 'groceries',
          title: 'Кофе в зёрнах',
          quantity: '1 пачка',
          bought: false,
          addedBy: 'Гость',
          addedByUserId: 1,
          source: 'demo',
          createdAt: now,
          boughtAt: null,
        },
        {
          id: 1002,
          listId: 101,
          category: 'groceries',
          title: 'Молоко овсяное',
          quantity: '2 л',
          bought: false,
          addedBy: 'Друг',
          addedByUserId: 2,
          source: 'demo',
          createdAt: now,
          boughtAt: null,
        },
        {
          id: 1003,
          listId: 101,
          category: 'groceries',
          title: 'Сыр пармезан',
          quantity: '200 г',
          bought: true,
          addedBy: 'Гость',
          addedByUserId: 1,
          source: 'demo',
          createdAt: now,
          boughtAt: now,
        },
      ],
      1,
    ),
    clothes: buildShoppingResponse(
      102,
      'Одежда (демо)',
      'clothes',
      now,
      [
        {
          id: 2001,
          listId: 102,
          category: 'clothes',
          title: 'Кроссовки для прогулок',
          quantity: '',
          bought: false,
          addedBy: 'Гость',
          addedByUserId: 1,
          source: 'demo',
          createdAt: now,
          boughtAt: null,
        },
      ],
      0,
    ),
    attention: buildShoppingResponse(
      103,
      'Требуют внимания (демо)',
      'attention',
      now,
      [
        {
          id: 3001,
          listId: 103,
          category: 'attention',
          title: 'Фильтры HEPA для приточки ASP-100',
          quantity: '2 шт',
          bought: false,
          addedBy: 'Гость',
          addedByUserId: 1,
          source: 'demo',
          createdAt: now,
          boughtAt: null,
        },
      ],
      0,
    ),
  }
}

export function createGuestShoppingHistory(category: ShoppingCategory): {
  headers: ShoppingListHeader[]
  details: Record<number, ActiveShoppingResponse>
} {
  const closedAt = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString()
  if (category !== 'groceries') {
    return { headers: [], details: {} }
  }
  const items: ShoppingItem[] = [
    {
      id: 9001,
      listId: 99,
      category: 'groceries',
      title: 'Яблоки',
      quantity: '1 кг',
      bought: true,
      addedBy: 'Гость',
      addedByUserId: 1,
      source: 'demo',
      createdAt: closedAt,
      boughtAt: closedAt,
    },
    {
      id: 9002,
      listId: 99,
      category: 'groceries',
      title: 'Чай зелёный',
      quantity: '1 уп',
      bought: true,
      addedBy: 'Гость',
      addedByUserId: 1,
      source: 'demo',
      createdAt: closedAt,
      boughtAt: closedAt,
    },
  ]
  const header: ShoppingListHeader = {
    id: 99,
    title: 'Прошлый поход в магазин (демо)',
    category: 'groceries',
    status: 'closed',
    createdAt: closedAt,
    closedAt,
    totalCount: 2,
    boughtCount: 2,
    remainingCount: 0,
  }
  return {
    headers: [header],
    details: {
      99: {
        list: header,
        items,
        closedListsCount: 1,
      },
    },
  }
}

function guestIsoDate(offsetDays: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function createGuestTaskTopics(): TaskTopic[] {
  const now = new Date().toISOString()
  return [
    { id: 1, name: 'Личные', sortOrder: 10, createdAt: now },
    { id: 2, name: 'Ремонт', sortOrder: 20, createdAt: now },
    { id: 3, name: 'Умный дом', sortOrder: 30, createdAt: now },
    { id: 4, name: 'Дом и быт', sortOrder: 40, createdAt: now },
  ]
}

export function createGuestTasks(): HouseholdTask[] {
  const now = new Date().toISOString()
  return [
    {
      id: 5001,
      title: 'Проверить фильтры в приточках спальни и детской',
      done: false,
      createdBy: 'Гость',
      createdByUserId: 1,
      source: 'demo',
      dueDate: null,
      topicId: 3,
      topicName: 'Умный дом',
      createdAt: now,
      doneAt: null,
    },
    {
      id: 5002,
      title: 'Запустить робот-пылесос после прогулки',
      done: false,
      createdBy: 'Друг',
      createdByUserId: 2,
      source: 'demo',
      dueDate: null,
      topicId: 4,
      topicName: 'Дом и быт',
      createdAt: now,
      doneAt: null,
    },
    {
      id: 5003,
      title: 'Посмотреть показатели CO₂ на пульте (демо)',
      done: true,
      createdBy: 'Гость',
      createdByUserId: 1,
      source: 'demo',
      dueDate: null,
      topicId: 3,
      topicName: 'Умный дом',
      createdAt: now,
      doneAt: now,
    },
    {
      id: 5004,
      title: 'Передать показания счётчиков воды',
      done: false,
      createdBy: 'Гость',
      createdByUserId: 1,
      source: 'demo',
      dueDate: guestIsoDate(0),
      topicId: 4,
      topicName: 'Дом и быт',
      createdAt: now,
      doneAt: null,
    },
    {
      id: 5006,
      title: 'Полить комнатные растения',
      done: false,
      createdBy: 'Друг',
      createdByUserId: 2,
      source: 'demo',
      dueDate: guestIsoDate(1),
      topicId: 1,
      topicName: 'Личные',
      createdAt: now,
      doneAt: null,
    },
    {
      id: 5005,
      title: 'Замена фильтров приточки Ballu ASP-100',
      done: false,
      createdBy: 'Друг',
      createdByUserId: 2,
      source: 'demo',
      dueDate: guestIsoDate(3),
      topicId: 2,
      topicName: 'Ремонт',
      createdAt: now,
      doneAt: null,
    },
  ]
}

export function createGuestNotes(): IdeaNote[] {
  const now = new Date().toISOString()
  return [
    {
      id: 7001,
      title: 'Сценарий «Кино» в гостиной',
      rawText: 'Приглушать основной свет и оставлять мягкую подсветку при запуске фильма #scenes #light',
      transcript: '',
      markdownBody:
        '---\ntags: [scenes, light]\nsource: demo\n---\n\n# Сценарий «Кино» в гостиной\n\nПриглушать основной свет и оставлять мягкую подсветку при запуске фильма',
      tags: 'scenes, light',
      sourceType: 'demo',
      status: 'inbox',
      author: 'Гость',
      telegramMessageId: null,
      createdAt: now,
      processedAt: null,
    },
    {
      id: 7002,
      title: 'Умный дом на Wiren Board + MQTT',
      rawText:
        'Это демо-заметка для гостей. В реальной системе заметки из Telegram-бота и пульта сохраняются в PostgreSQL и экспортируются в Markdown #smarthome #demo',
      transcript: '',
      markdownBody:
        '---\ntags: [smarthome, demo]\nsource: demo\n---\n\n# Умный дом на Wiren Board + MQTT\n\nЭто демо-заметка для гостей.',
      tags: 'smarthome, demo',
      sourceType: 'demo',
      status: 'inbox',
      author: 'Гость',
      telegramMessageId: null,
      createdAt: now,
      processedAt: null,
    },
  ]
}

export function createGuestTrash(): TrashStatus {
  return {
    needed: false,
    note: '',
    updatedBy: 'Гость',
    source: 'demo',
    updatedAt: new Date().toISOString(),
    lastRemindedAt: null,
    doorOpen: false,
    alertActive: false,
    recentEvents: [],
  }
}

export function createGuestVacuumSchedules(): VacuumSchedule[] {
  return [
    {
      id: 8001,
      enabled: true,
      kind: 'recurring',
      timeOfDay: '11:00',
      days: [1, 3, 5],
      runDate: null,
      label: 'Будни (демо)',
      createdBy: 'Гость',
      source: 'demo',
      lastRunAt: null,
      lastRunStatus: '',
      lastRunDetail: '',
      createdAt: new Date().toISOString(),
    },
  ]
}
