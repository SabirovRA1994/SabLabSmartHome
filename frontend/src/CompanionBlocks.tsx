import { useEffect, useState, type FormEvent } from 'react'
import {
  AuthRequiredError,
  addShoppingItems,
  clearDoneTasks,
  closeShoppingList,
  copyShoppingListToActive,
  createNote,
  createTask,
  createTaskTopic,
  deleteNote,
  deleteShoppingItem,
  deleteTask,
  deleteTaskTopic,
  fetchNotes,
  fetchShoppingList,
  fetchShoppingLists,
  fetchShoppingOverview,
  fetchTasks,
  fetchTaskTopics,
  renameTaskTopic,
  setTrashNeeded,
  toggleShoppingItem,
  toggleTask,
  triggerTrashTestAlert,
  updateNote,
  updateNoteStatus,
  updateShoppingItem,
  updateTask,
  updateTaskDueDate,
  type ActiveShoppingResponse,
  type FamilyUser,
  type HouseholdTask,
  type IdeaNote,
  type ShoppingCategory,
  type ShoppingListHeader,
  type ShoppingOverview,
  type TaskTopic,
  type TrashStatus,
} from './api'

const SHOPPING_TABS: { id: ShoppingCategory; label: string; shortLabel: string }[] = [
  { id: 'groceries', label: 'Продукты и дом', shortLabel: 'Продукты' },
  { id: 'clothes', label: 'Одежда', shortLabel: 'Одежда' },
  { id: 'attention', label: 'Требуют внимания', shortLabel: 'Внимание' },
]
import {
  IconCalendar,
  IconCart,
  IconCheck,
  IconClose,
  IconEdit,
  IconGear,
  IconHistory,
  IconNote,
  IconPlus,
  IconTrash,
} from './icons'
import {
  createGuestNotes,
  createGuestShoppingHistory,
  recalculateShoppingResponse,
} from './guestDemo'

export function playTrashChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) {
      return
    }
    const ctx = new AudioCtx()
    const now = ctx.currentTime
    const notes = [587.33, 880]
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, now + idx * 0.16)
      gain.gain.setValueAtTime(0.001, now + idx * 0.16)
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.16 + 0.03)
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.35)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + idx * 0.16)
      osc.stop(now + idx * 0.16 + 0.38)
    })
    window.setTimeout(() => {
      void ctx.close()
    }, 900)
  } catch {
    // Ignore Safari autoplay restrictions before user interaction
  }
}

function formatShortDateTime(iso?: string | null): string {
  if (!iso) {
    return ''
  }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return ''
  }
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function ActorPicker({
  users,
  selectedUserId,
  onSelect,
}: {
  users: FamilyUser[]
  selectedUserId?: number
  onSelect: (id: number) => void
}) {
  if (users.length === 0) {
    return null
  }
  return (
    <div className="actor-picker" role="group" aria-label="От кого добавить">
      <span className="actor-label">От кого:</span>
      {users.map((u) => {
        const active = selectedUserId === u.id
        return (
          <button
            key={u.id}
            type="button"
            className={active ? 'actor-chip is-active' : 'actor-chip'}
            aria-pressed={active}
            onClick={() => onSelect(u.id)}
          >
            {u.displayName}
          </button>
        )
      })}
    </div>
  )
}

export function TrashReminderCard({
  trash,
  selectedUserId,
  onChanged,
  onAuthExpired,
  onError,
}: {
  trash: TrashStatus | null
  selectedUserId?: number
  onChanged: (next: TrashStatus) => void
  onAuthExpired: () => void
  onError: (msg: string) => void
}) {
  const [busy, setBusy] = useState(false)
  const needed = trash?.needed ?? false

  async function toggleTrash(next: boolean) {
    setBusy(true)
    onError('')
    try {
      const updated = await setTrashNeeded(next, '', selectedUserId)
      onChanged(updated)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить статус мусора')
    } finally {
      setBusy(false)
    }
  }

  async function runTest() {
    setBusy(true)
    onError('')
    try {
      const updated = await triggerTrashTestAlert()
      onChanged(updated)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось запустить тест')
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={needed ? 'tile trash-card is-needed' : 'tile trash-card'}>
      <div className="trash-card-main">
        <span className={needed ? 'tile-icon is-on' : 'tile-icon'}>
          <IconTrash />
        </span>
        <div className="trash-card-copy">
          <h3>{needed ? 'Надо вынести мусор' : 'Мусор вынесен'}</h3>
          <p className="tile-meta">
            {needed
              ? [
                  trash?.note || 'Напомню при открытии входной двери (iPad + Яндекс Станции)',
                  trash?.updatedBy ? `· ${trash.updatedBy}` : '',
                  trash?.updatedAt ? `· ${formatShortDateTime(trash.updatedAt)}` : '',
                ]
                  .filter(Boolean)
                  .join(' ')
              : 'Нажмите, когда пакет нужно будет захватить при выходе'}
          </p>
        </div>
      </div>
      <div className="trash-card-actions">
        {needed ? (
          <>
            <button
              type="button"
              className="companion-btn is-primary"
              disabled={busy}
              onClick={() => void toggleTrash(false)}
            >
              <IconCheck className="btn-glyph" />
              Вынес
            </button>
            <button
              type="button"
              className="companion-btn"
              disabled={busy}
              title="Проверить баннер, звук на iPad, Яндекс Станции и пуш в Telegram"
              onClick={() => void runTest()}
            >
              Тест двери
            </button>
          </>
        ) : (
          <button
            type="button"
            className="companion-btn"
            disabled={busy}
            onClick={() => void toggleTrash(true)}
          >
            <IconTrash className="btn-glyph" />
            Надо вынести
          </button>
        )}
      </div>
    </article>
  )
}

export function ShoppingBlock({
  category,
  shopping,
  overview,
  users,
  selectedUserId,
  isGuest = false,
  onOverviewChanged,
  onAuthExpired,
  onError,
}: {
  category: ShoppingCategory
  shopping: ActiveShoppingResponse | null
  overview?: ShoppingOverview | null
  users?: FamilyUser[]
  selectedUserId?: number
  isGuest?: boolean
  onOverviewChanged: (next: ShoppingOverview) => void
  onAuthExpired: () => void
  onError: (msg: string) => void
}) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [togglingId, setTogglingId] = useState<number | null>(null)
  const [editingItemId, setEditingItemId] = useState<number | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [editingQty, setEditingQty] = useState('')
  const [closeModalOpen, setCloseModalOpen] = useState(false)
  const [nextListTitle, setNextListTitle] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [headers, setHeaders] = useState<ShoppingListHeader[]>([])
  const [selectedHistory, setSelectedHistory] = useState<ActiveShoppingResponse | null>(null)
  const [historyLoading, setHistoryLoading] = useState(false)

  const items = shopping?.items ?? []
  const unbought = items.filter((item) => !item.bought)
  const bought = items.filter((item) => item.bought)
  const listHeader = shopping?.list
  const actorName = users?.find((u) => u.id === selectedUserId)?.displayName ?? 'Гость'

  async function refreshOverview() {
    const next = await fetchShoppingOverview()
    onOverviewChanged(next)
  }

  async function handleAdd(event: FormEvent) {
    event.preventDefault()
    const raw = draft.trim()
    if (!raw) {
      return
    }
    const parts = raw
      .split(/[,\n;]+/)
      .map((part) => part.trim())
      .filter(Boolean)
    if (parts.length === 0) {
      return
    }
    if (isGuest && overview && shopping) {
      const now = new Date().toISOString()
      const baseId = Date.now()
      const created = parts.map((title, idx) => ({
        id: baseId + idx,
        listId: shopping.list.id,
        category,
        title,
        quantity: '',
        bought: false,
        addedBy: actorName,
        addedByUserId: selectedUserId ?? null,
        source: 'demo',
        createdAt: now,
        boughtAt: null,
      }))
      onOverviewChanged({
        ...overview,
        [category]: recalculateShoppingResponse(shopping, [...shopping.items, ...created]),
      })
      setDraft('')
      return
    }
    setBusy(true)
    onError('')
    try {
      const res = await addShoppingItems(
        parts.map((title) => ({ title, category })),
        selectedUserId,
        category,
      )
      onOverviewChanged(res.overview)
      setDraft('')
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось добавить покупку')
    } finally {
      setBusy(false)
    }
  }

  async function handleToggle(id: number, currentBought: boolean) {
    if (isGuest && overview && shopping) {
      const now = new Date().toISOString()
      const nextItems = shopping.items.map((item) =>
        item.id === id
          ? { ...item, bought: !currentBought, boughtAt: !currentBought ? now : null }
          : item,
      )
      onOverviewChanged({
        ...overview,
        [category]: recalculateShoppingResponse(shopping, nextItems),
      })
      return
    }
    setTogglingId(id)
    onError('')
    try {
      await toggleShoppingItem(id, !currentBought)
      await refreshOverview()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить товар')
    } finally {
      setTogglingId(null)
    }
  }

  async function handleDelete(id: number) {
    if (isGuest && overview && shopping) {
      const nextItems = shopping.items.filter((item) => item.id !== id)
      onOverviewChanged({
        ...overview,
        [category]: recalculateShoppingResponse(shopping, nextItems),
      })
      return
    }
    setTogglingId(id)
    onError('')
    try {
      await deleteShoppingItem(id)
      await refreshOverview()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось удалить товар')
    } finally {
      setTogglingId(null)
    }
  }

  async function handleCloseList(carryOverUnbought: boolean) {
    if (isGuest && overview && shopping) {
      const carried = carryOverUnbought ? shopping.items.filter((item) => !item.bought) : []
      const nextTitle = nextListTitle.trim() || `${shopping.list.title}`
      const nextResp = recalculateShoppingResponse(
        {
          ...shopping,
          list: {
            ...shopping.list,
            id: shopping.list.id + 1,
            title: nextTitle,
            createdAt: new Date().toISOString(),
          },
        },
        carried,
        shopping.closedListsCount + 1,
      )
      onOverviewChanged({
        ...overview,
        [category]: nextResp,
      })
      setCloseModalOpen(false)
      setNextListTitle('')
      return
    }
    setBusy(true)
    onError('')
    try {
      await closeShoppingList(carryOverUnbought, nextListTitle, category)
      await refreshOverview()
      setCloseModalOpen(false)
      setNextListTitle('')
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось закрыть список')
    } finally {
      setBusy(false)
    }
  }

  async function openHistory() {
    setHistoryOpen(true)
    setSelectedHistory(null)
    if (isGuest) {
      const demo = createGuestShoppingHistory(category)
      setHeaders(demo.headers)
      return
    }
    setHistoryLoading(true)
    try {
      const list = await fetchShoppingLists(category, 30)
      setHeaders(list)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось загрузить историю списков')
    } finally {
      setHistoryLoading(false)
    }
  }

  async function inspectHeader(id: number) {
    if (isGuest) {
      const demo = createGuestShoppingHistory(category)
      setSelectedHistory(demo.details[id] ?? null)
      return
    }
    setHistoryLoading(true)
    try {
      const detail = await fetchShoppingList(id)
      setSelectedHistory(detail)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось открыть список')
    } finally {
      setHistoryLoading(false)
    }
  }

  async function handleCopyFromHistory(id: number) {
    if (isGuest && overview && shopping && selectedHistory) {
      const now = new Date().toISOString()
      const baseId = Date.now()
      const copied = selectedHistory.items.map((item, idx) => ({
        ...item,
        id: baseId + idx,
        listId: shopping.list.id,
        bought: false,
        boughtAt: null,
        createdAt: now,
      }))
      onOverviewChanged({
        ...overview,
        [category]: recalculateShoppingResponse(shopping, [...shopping.items, ...copied]),
      })
      setHistoryOpen(false)
      return
    }
    setBusy(true)
    try {
      const res = await copyShoppingListToActive(id)
      onOverviewChanged(res.overview)
      setHistoryOpen(false)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось скопировать позиции')
    } finally {
      setBusy(false)
    }
  }

  function startEditItem(item: { id: number; title: string; quantity: string }) {
    if (editingItemId === item.id) {
      setEditingItemId(null)
      return
    }
    setEditingItemId(item.id)
    setEditingTitle(item.title)
    setEditingQty(item.quantity || '')
  }

  async function handleSaveItem(event: FormEvent, id: number) {
    event.preventDefault()
    const cleanTitle = editingTitle.trim()
    const cleanQty = editingQty.trim()
    if (!cleanTitle) {
      return
    }
    if (isGuest && overview && shopping) {
      const nextItems = shopping.items.map((item) =>
        item.id === id ? { ...item, title: cleanTitle, quantity: cleanQty } : item,
      )
      onOverviewChanged({
        ...overview,
        [category]: recalculateShoppingResponse(shopping, nextItems),
      })
      setEditingItemId(null)
      return
    }
    setTogglingId(id)
    onError('')
    try {
      await updateShoppingItem(id, cleanTitle, cleanQty)
      setEditingItemId(null)
      await refreshOverview()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить позицию')
    } finally {
      setTogglingId(null)
    }
  }

  function renderShoppingRow(item: ShoppingOverview[ShoppingCategory]['items'][number], isBoughtRow: boolean) {
    const isEditing = editingItemId === item.id
    return (
      <li
        key={item.id}
        className={isBoughtRow ? 'shopping-item is-bought task-row-wrap' : 'shopping-item task-row-wrap'}
      >
        <div className="task-row-main">
          <button
            type="button"
            className="shopping-check"
            disabled={togglingId === item.id}
            onClick={() => void handleToggle(item.id, item.bought)}
          >
            <span className={isBoughtRow ? 'shopping-box is-checked' : 'shopping-box'} aria-hidden="true">
              {isBoughtRow ? <IconCheck /> : null}
            </span>
            <span className="shopping-item-copy">
              <span className="shopping-item-title">{item.title}</span>
              {item.quantity ? <span className="shopping-qty">{item.quantity}</span> : null}
              {!isBoughtRow && item.addedBy ? <span className="shopping-meta">{item.addedBy}</span> : null}
            </span>
          </button>
          <button
            type="button"
            className={isEditing ? 'task-action-btn is-active' : 'task-action-btn'}
            aria-label={`Править ${item.title}`}
            title="Редактировать"
            disabled={togglingId === item.id}
            onClick={() => startEditItem(item)}
          >
            <IconEdit />
          </button>
          <button
            type="button"
            className="shopping-del"
            aria-label={`Удалить ${item.title}`}
            disabled={togglingId === item.id}
            onClick={() => void handleDelete(item.id)}
          >
            <IconClose />
          </button>
        </div>
        {isEditing ? (
          <form
            className="inline-edit-form"
            onSubmit={(event) => void handleSaveItem(event, item.id)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setEditingItemId(null)
            }}
          >
            <input
              type="text"
              className="inline-edit-input"
              value={editingTitle}
              disabled={togglingId === item.id}
              placeholder="Название покупки"
              autoFocus
              onChange={(event) => setEditingTitle(event.target.value)}
            />
            <input
              type="text"
              className="inline-edit-qty"
              value={editingQty}
              disabled={togglingId === item.id}
              placeholder="Кол-во"
              onChange={(event) => setEditingQty(event.target.value)}
            />
            <button
              type="submit"
              className="companion-pill is-accent"
              disabled={togglingId === item.id || !editingTitle.trim()}
            >
              Сохранить
            </button>
            <button
              type="button"
              className="companion-pill"
              onClick={() => setEditingItemId(null)}
            >
              Отмена
            </button>
          </form>
        ) : null}
      </li>
    )
  }

  return (
    <section className="block">
      <div className="section-head">
        <h2>Покупки</h2>
        <div className="section-actions">
          <button type="button" className="companion-pill" onClick={() => void openHistory()}>
            <IconHistory className="btn-glyph" />
            Списки{shopping?.closedListsCount ? ` (${shopping.closedListsCount})` : ''}
          </button>
          <button
            type="button"
            className="companion-pill is-accent"
            disabled={busy}
            onClick={() => setCloseModalOpen(true)}
          >
            Закрыть список
          </button>
        </div>
      </div>

      <article className="tile shopping-card">
        <div className="shopping-head">
          <div className="shopping-title-wrap">
            <span className={unbought.length > 0 ? 'tile-icon is-on' : 'tile-icon'}>
              <IconCart />
            </span>
            <div>
              <h3>{listHeader?.title ?? 'Список покупок'}</h3>
              <p className="tile-meta">
                {items.length === 0
                  ? 'Пусто — добавьте здесь или в топике Telegram'
                  : `Осталось ${unbought.length} из ${items.length}`}
              </p>
            </div>
          </div>
          {items.length > 0 ? (
            <span className="shopping-counter">
              {bought.length}/{items.length}
            </span>
          ) : null}
        </div>

        <form className="shopping-add" onSubmit={(event) => void handleAdd(event)}>
          <input
            type="text"
            value={draft}
            disabled={busy}
            placeholder="Добавить покупку (можно через запятую)…"
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit" className="shopping-add-btn" disabled={busy || !draft.trim()} aria-label="Добавить">
            <IconPlus className="btn-glyph" />
          </button>
        </form>

        {items.length > 0 ? (
          <ul className="shopping-list">
            {unbought.map((item) => renderShoppingRow(item, false))}
            {bought.map((item) => renderShoppingRow(item, true))}
          </ul>
        ) : null}
      </article>

      {closeModalOpen ? (
        <div className="modal-scrim" role="presentation" onClick={() => setCloseModalOpen(false)}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-label="Закрыть список покупок"
            onClick={(event) => event.stopPropagation()}
          >
            <h2>Закрыть список?</h2>
            <p>
              Текущий список «{listHeader?.title}» сохранится в архиве, и откроется новая таблица покупок.
            </p>
            <label className="modal-field">
              Название нового списка (необязательно)
              <input
                type="text"
                value={nextListTitle}
                placeholder="Например: Лента / Продукты"
                onChange={(event) => setNextListTitle(event.target.value)}
              />
            </label>
            <div className="modal-actions">
              {unbought.length > 0 ? (
                <button
                  type="button"
                  className="modal-ok"
                  disabled={busy}
                  onClick={() => void handleCloseList(true)}
                >
                  Перенести остаток ({unbought.length})
                </button>
              ) : null}
              <button
                type="button"
                className={unbought.length === 0 ? 'modal-ok' : 'modal-secondary'}
                disabled={busy}
                onClick={() => void handleCloseList(false)}
              >
                {unbought.length > 0 ? 'Начать с чистого листа' : 'Закрыть и создать новый'}
              </button>
              <button type="button" className="modal-secondary" onClick={() => setCloseModalOpen(false)}>
                Отмена
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {historyOpen ? (
        <div className="modal-scrim" role="presentation" onClick={() => setHistoryOpen(false)}>
          <div
            className="modal modal-wide"
            role="dialog"
            aria-modal="true"
            aria-label="Архив списков покупок"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head-row">
              <h2>{selectedHistory ? selectedHistory.list.title : 'Списки покупок'}</h2>
              <button
                type="button"
                className="lights-sheet-close"
                aria-label="Закрыть"
                onClick={() => setHistoryOpen(false)}
              >
                <IconClose />
              </button>
            </div>

            {historyLoading ? (
              <p className="tile-meta">Загрузка…</p>
            ) : selectedHistory ? (
              <>
                <p className="tile-meta">
                  Создан: {formatShortDateTime(selectedHistory.list.createdAt)}
                  {selectedHistory.list.closedAt
                    ? ` · Закрыт: ${formatShortDateTime(selectedHistory.list.closedAt)}`
                    : ' · Активный'}
                </p>
                <ul className="history-items">
                  {selectedHistory.items.map((item) => (
                    <li key={item.id} className={item.bought ? 'is-bought' : undefined}>
                      <span>{item.bought ? '✓ ' : '• '}{item.title}</span>
                      {item.quantity ? <span className="shopping-qty">{item.quantity}</span> : null}
                    </li>
                  ))}
                  {selectedHistory.items.length === 0 ? (
                    <li className="tile-meta">В этом списке не было позиций</li>
                  ) : null}
                </ul>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="modal-secondary"
                    onClick={() => setSelectedHistory(null)}
                  >
                    ← Все списки
                  </button>
                  {selectedHistory.list.status === 'closed' && selectedHistory.items.length > 0 ? (
                    <button
                      type="button"
                      className="modal-ok"
                      disabled={busy}
                      onClick={() => void handleCopyFromHistory(selectedHistory.list.id)}
                    >
                      Скопировать в активный
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <ul className="history-headers">
                {headers.map((header) => (
                  <li key={header.id}>
                    <button
                      type="button"
                      className="history-row-btn"
                      onClick={() => void inspectHeader(header.id)}
                    >
                      <span className="history-row-title">
                        {header.title}
                        {header.status === 'active' ? (
                          <span className="history-badge">активный</span>
                        ) : null}
                      </span>
                      <span className="tile-meta">
                        {formatShortDateTime(header.createdAt)} · {header.boughtCount}/{header.totalCount}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </section>
  )
}

export function TrashDoorAlertModal({
  trash,
  onMarkDone,
  onDismiss,
}: {
  trash: TrashStatus
  onMarkDone: () => void
  onDismiss: () => void
}) {
  return (
    <div className="modal-scrim" role="presentation">
      <div className="modal trash-alert-modal" role="dialog" aria-modal="true" aria-label="Напоминание о мусоре">
        <div className="trash-alert-head">
          <span className="tile-icon is-on">
            <IconTrash />
          </span>
          <h2>Захвати мусор!</h2>
        </div>
        <p>
          {trash.note
            ? `Входная дверь открылась. Заметка: ${trash.note}`
            : 'Открыта входная дверь — не забудь выкинуть мусор.'}
        </p>
        <div className="modal-actions">
          <button type="button" className="modal-ok" onClick={onMarkDone}>
            Вынес ✓
          </button>
          <button type="button" className="modal-secondary" onClick={onDismiss}>
            Позже
          </button>
        </div>
      </div>
    </div>
  )
}

export function ShoppingPage({
  overview,
  users,
  selectedUserId,
  isGuest = false,
  onSelectUser,
  onOverviewChanged,
  onAuthExpired,
  onError,
}: {
  overview: ShoppingOverview | null
  users: FamilyUser[]
  selectedUserId?: number
  isGuest?: boolean
  onSelectUser: (id: number) => void
  onOverviewChanged: (next: ShoppingOverview) => void
  onAuthExpired: () => void
  onError: (msg: string) => void
}) {
  const [category, setCategory] = useState<ShoppingCategory>('groceries')
  const current = overview?.[category] ?? null

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Компаньон</p>
          <h1>Покупки</h1>
        </div>
        <ActorPicker users={users} selectedUserId={selectedUserId} onSelect={onSelectUser} />
      </header>

      <div className="segmented shopping-segmented" role="tablist" aria-label="Категории покупок">
        {SHOPPING_TABS.map((tab) => {
          const count = overview?.[tab.id]?.list.remainingCount ?? 0
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={category === tab.id}
              className={category === tab.id ? 'is-active' : undefined}
              onClick={() => setCategory(tab.id)}
            >
              <span className="tab-label-full">{tab.label}</span>
              <span className="tab-label-short">{tab.shortLabel}</span>
              {count > 0 ? ` (${count})` : ''}
            </button>
          )
        })}
      </div>

      <ShoppingBlock
        category={category}
        shopping={current}
        overview={overview}
        users={users}
        selectedUserId={selectedUserId}
        isGuest={isGuest}
        onOverviewChanged={onOverviewChanged}
        onAuthExpired={onAuthExpired}
        onError={onError}
      />
    </div>
  )
}

const CALENDAR_MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
]

const CALENDAR_MONTHS_GEN = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

const CALENDAR_MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
]

const CALENDAR_WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']

function toIsoDate(year: number, monthIndex: number, day: number): string {
  const m = String(monthIndex + 1).padStart(2, '0')
  const d = String(day).padStart(2, '0')
  return `${year}-${m}-${d}`
}

function getTodayIso(): string {
  const now = new Date()
  return toIsoDate(now.getFullYear(), now.getMonth(), now.getDate())
}

function parseIsoDate(iso: string): { year: number; month: number; day: number } | null {
  const parts = iso.split('-')
  if (parts.length !== 3) {
    return null
  }
  const year = Number(parts[0])
  const month = Number(parts[1]) - 1
  const day = Number(parts[2])
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null
  }
  if (month < 0 || month > 11 || day < 1 || day > 31) {
    return null
  }
  return { year, month, day }
}

function addDaysIso(iso: string, delta: number): string {
  const parsed = parseIsoDate(iso)
  if (!parsed) {
    return iso
  }
  const d = new Date(parsed.year, parsed.month, parsed.day + delta)
  return toIsoDate(d.getFullYear(), d.getMonth(), d.getDate())
}

function formatShortDueDate(iso: string, todayIso: string): string {
  const parsed = parseIsoDate(iso)
  const today = parseIsoDate(todayIso)
  if (!parsed) {
    return iso
  }
  const base = `${parsed.day} ${CALENDAR_MONTHS_SHORT[parsed.month]}`
  if (today && parsed.year !== today.year) {
    return `${base} ${parsed.year}`
  }
  return base
}

function formatCalendarBadge(
  iso: string,
  todayIso: string,
  done: boolean,
): { label: string; kind: 'overdue' | 'today' | 'tomorrow' | 'upcoming' } {
  const short = formatShortDueDate(iso, todayIso)
  if (!done && iso < todayIso) {
    return { label: `Просрочено · ${short}`, kind: 'overdue' }
  }
  if (iso === todayIso) {
    return { label: 'Сегодня', kind: 'today' }
  }
  if (iso === addDaysIso(todayIso, 1)) {
    return { label: 'Завтра', kind: 'tomorrow' }
  }
  return { label: short, kind: 'upcoming' }
}

function formatFullDateHeading(iso: string, todayIso: string): string {
  const parsed = parseIsoDate(iso)
  if (!parsed) {
    return iso
  }
  const d = new Date(parsed.year, parsed.month, parsed.day)
  const weekdayIdx = (d.getDay() + 6) % 7
  const today = parseIsoDate(todayIso)
  const yearSuffix = today && parsed.year !== today.year ? ` ${parsed.year}` : ''
  return `${parsed.day} ${CALENDAR_MONTHS_GEN[parsed.month]}${yearSuffix} · ${CALENDAR_WEEKDAYS[weekdayIdx]}`
}

function buildMonthGrid(year: number, month: number): { iso: string; day: number; inMonth: boolean }[] {
  const firstDay = new Date(year, month, 1)
  const startOffset = (firstDay.getDay() + 6) % 7 // Monday = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7
  const cells: { iso: string; day: number; inMonth: boolean }[] = []
  for (let i = 0; i < totalCells; i += 1) {
    const d = new Date(year, month, 1 - startOffset + i)
    cells.push({
      iso: toIsoDate(d.getFullYear(), d.getMonth(), d.getDate()),
      day: d.getDate(),
      inMonth: d.getMonth() === month,
    })
  }
  return cells
}

export function TasksPage({
  tasks,
  topics,
  users,
  selectedUserId,
  isGuest = false,
  tab: controlledTab,
  onTabChange,
  onOpenTopicsSettings,
  onSelectUser,
  onTasksChanged,
  onAuthExpired,
  onError,
}: {
  tasks: HouseholdTask[]
  topics: TaskTopic[]
  users: FamilyUser[]
  selectedUserId?: number
  isGuest?: boolean
  tab?: 'tasks' | 'calendar'
  onTabChange?: (next: 'tasks' | 'calendar') => void
  onOpenTopicsSettings?: () => void
  onSelectUser: (id: number) => void
  onTasksChanged: (next: HouseholdTask[]) => void
  onAuthExpired: () => void
  onError: (msg: string) => void
}) {
  const [todayIso] = useState(() => getTodayIso())
  const [localTab, setLocalTab] = useState<'tasks' | 'calendar'>('tasks')
  const tab = controlledTab ?? localTab
  const setTab = (next: 'tasks' | 'calendar') => {
    setLocalTab(next)
    onTabChange?.(next)
  }
  const [selectedTopicFilter, setSelectedTopicFilter] = useState<'all' | 'none' | number>('all')
  const [draft, setDraft] = useState('')
  const [draftTopicId, setDraftTopicId] = useState<number | null>(null)
  const [taskDueDate, setTaskDueDate] = useState('')
  const [calendarDueDate, setCalendarDueDate] = useState(() => getTodayIso())
  const [viewYear, setViewYear] = useState(() => new Date().getFullYear())
  const [viewMonth, setViewMonth] = useState(() => new Date().getMonth())
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [editingDateId, setEditingDateId] = useState<number | null>(null)
  const [editingDateValue, setEditingDateValue] = useState('')
  const [editingTaskId, setEditingTaskId] = useState<number | null>(null)
  const [editingTaskTitle, setEditingTaskTitle] = useState('')
  const [editingTaskTopicId, setEditingTaskTopicId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [togglingId, setTogglingId] = useState<number | null>(null)

  const effectiveTopicFilter: 'all' | 'none' | number =
    typeof selectedTopicFilter === 'number' && !topics.some((t) => t.id === selectedTopicFilter)
      ? 'all'
      : selectedTopicFilter

  function matchesTopic(task: HouseholdTask): boolean {
    if (effectiveTopicFilter === 'all') {
      return true
    }
    if (effectiveTopicFilter === 'none') {
      return task.topicId == null
    }
    return task.topicId === effectiveTopicFilter
  }

  function handleSelectTopicFilter(next: 'all' | 'none' | number) {
    setSelectedTopicFilter(next)
    if (typeof next === 'number') {
      setDraftTopicId(next)
    } else {
      setDraftTopicId(null)
    }
  }

  const allUndatedTasks = tasks.filter((t) => !t.dueDate)
  const allOpenUndated = allUndatedTasks.filter((t) => !t.done)
  const undatedTasks = allUndatedTasks.filter(matchesTopic)
  const openUndated = undatedTasks.filter((t) => !t.done)
  const doneUndated = undatedTasks.filter((t) => t.done)

  const allCalendarTasks = tasks.filter((t) => Boolean(t.dueDate))
  const allOpenCalendar = allCalendarTasks.filter((t) => !t.done)
  const calendarTasks = allCalendarTasks.filter(matchesTopic)
  const openCalendar = calendarTasks
    .filter((t) => !t.done)
    .slice()
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))
  const doneCalendar = calendarTasks
    .filter((t) => t.done)
    .slice()
    .sort((a, b) => (b.dueDate || '').localeCompare(a.dueDate || ''))

  const currentTabBaseTasks = tab === 'tasks' ? allUndatedTasks : allCalendarTasks
  const currentTabOpenTasks = tab === 'tasks' ? allOpenUndated : allOpenCalendar
  const currentTabHasNoTopic = currentTabBaseTasks.some((t) => t.topicId == null)
  const currentTabOpenNoTopicCount = currentTabOpenTasks.filter((t) => t.topicId == null).length

  const visibleOpenCalendar = selectedDate
    ? openCalendar.filter((t) => t.dueDate === selectedDate)
    : openCalendar
  const visibleDoneCalendar = selectedDate
    ? doneCalendar.filter((t) => t.dueDate === selectedDate)
    : doneCalendar

  const tasksByDate: Record<string, { open: number; done: number }> = {}
  for (const t of calendarTasks) {
    if (!t.dueDate) {
      continue
    }
    if (!tasksByDate[t.dueDate]) {
      tasksByDate[t.dueDate] = { open: 0, done: 0 }
    }
    if (t.done) {
      tasksByDate[t.dueDate].done += 1
    } else {
      tasksByDate[t.dueDate].open += 1
    }
  }

  const monthCells = buildMonthGrid(viewYear, viewMonth)
  const actorName = users.find((u) => u.id === selectedUserId)?.displayName ?? 'Гость'

  async function refresh() {
    const next = await fetchTasks()
    onTasksChanged(next)
  }

  function focusCalendarDate(iso: string) {
    const parsed = parseIsoDate(iso)
    if (parsed) {
      setViewYear(parsed.year)
      setViewMonth(parsed.month)
    }
    setSelectedDate(iso)
    setCalendarDueDate(iso)
  }

  function shiftMonth(delta: number) {
    const d = new Date(viewYear, viewMonth + delta, 1)
    setViewYear(d.getFullYear())
    setViewMonth(d.getMonth())
  }

  function jumpToday() {
    const parsed = parseIsoDate(todayIso)
    if (parsed) {
      setViewYear(parsed.year)
      setViewMonth(parsed.month)
    }
    setSelectedDate(todayIso)
    setCalendarDueDate(todayIso)
  }

  function handlePickDay(iso: string) {
    if (selectedDate === iso) {
      setSelectedDate(null)
      return
    }
    focusCalendarDate(iso)
  }

  async function handleAdd(event: FormEvent, dueDateInput: string) {
    event.preventDefault()
    const title = draft.trim()
    const cleanDue = dueDateInput.trim() || null
    if (!title) {
      return
    }
    if (tab === 'calendar' && !cleanDue) {
      onError('Выберите дату для добавления в календарь')
      return
    }
    const effectiveDraftTopicId =
      draftTopicId !== null && topics.some((t) => t.id === draftTopicId) ? draftTopicId : null
    if (isGuest) {
      const matchedTopic =
        effectiveDraftTopicId !== null
          ? (topics.find((t) => t.id === effectiveDraftTopicId) ?? null)
          : null
      const created: HouseholdTask = {
        id: Date.now(),
        title,
        done: false,
        createdBy: actorName,
        createdByUserId: selectedUserId ?? null,
        source: 'demo',
        dueDate: cleanDue,
        topicId: matchedTopic ? matchedTopic.id : null,
        topicName: matchedTopic ? matchedTopic.name : null,
        createdAt: new Date().toISOString(),
        doneAt: null,
      }
      onTasksChanged([created, ...tasks])
      setDraft('')
      if (tab === 'tasks' && cleanDue) {
        setTaskDueDate('')
        setTab('calendar')
        focusCalendarDate(cleanDue)
      } else if (cleanDue) {
        const parsed = parseIsoDate(cleanDue)
        if (parsed) {
          setViewYear(parsed.year)
          setViewMonth(parsed.month)
        }
      }
      return
    }
    setBusy(true)
    onError('')
    try {
      await createTask(title, selectedUserId, cleanDue, effectiveDraftTopicId)
      setDraft('')
      if (tab === 'tasks' && cleanDue) {
        setTaskDueDate('')
        setTab('calendar')
        focusCalendarDate(cleanDue)
      } else if (cleanDue) {
        const parsed = parseIsoDate(cleanDue)
        if (parsed) {
          setViewYear(parsed.year)
          setViewMonth(parsed.month)
        }
      }
      await refresh()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось добавить дело')
    } finally {
      setBusy(false)
    }
  }

  async function handleToggle(id: number, currentDone: boolean) {
    if (isGuest) {
      const now = new Date().toISOString()
      onTasksChanged(
        tasks.map((task) =>
          task.id === id ? { ...task, done: !currentDone, doneAt: !currentDone ? now : null } : task,
        ),
      )
      return
    }
    setTogglingId(id)
    onError('')
    try {
      await toggleTask(id, !currentDone)
      await refresh()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить дело')
    } finally {
      setTogglingId(null)
    }
  }

  async function handleSaveDueDate(id: number, nextDue: string | null) {
    const cleanDue = nextDue && nextDue.trim() ? nextDue.trim() : null
    if (isGuest) {
      onTasksChanged(
        tasks.map((task) => (task.id === id ? { ...task, dueDate: cleanDue } : task)),
      )
      setEditingDateId(null)
      if (cleanDue && tab === 'tasks') {
        setTab('calendar')
        focusCalendarDate(cleanDue)
      }
      return
    }
    setTogglingId(id)
    onError('')
    try {
      await updateTaskDueDate(id, cleanDue)
      setEditingDateId(null)
      if (cleanDue && tab === 'tasks') {
        setTab('calendar')
        focusCalendarDate(cleanDue)
      }
      await refresh()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить дату')
    } finally {
      setTogglingId(null)
    }
  }

  async function handleDelete(id: number) {
    if (isGuest) {
      onTasksChanged(tasks.filter((task) => task.id !== id))
      if (editingDateId === id) {
        setEditingDateId(null)
      }
      return
    }
    setTogglingId(id)
    onError('')
    try {
      await deleteTask(id)
      if (editingDateId === id) {
        setEditingDateId(null)
      }
      await refresh()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось удалить дело')
    } finally {
      setTogglingId(null)
    }
  }

  async function handleClearDone(scope: 'undated' | 'dated') {
    if (isGuest) {
      onTasksChanged(
        tasks.filter((task) => {
          if (!task.done) {
            return true
          }
          return scope === 'dated' ? !task.dueDate : Boolean(task.dueDate)
        }),
      )
      return
    }
    setBusy(true)
    onError('')
    try {
      await clearDoneTasks(scope)
      await refresh()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось очистить выполненные')
    } finally {
      setBusy(false)
    }
  }

  function startEditDate(task: HouseholdTask) {
    setEditingTaskId(null)
    if (editingDateId === task.id) {
      setEditingDateId(null)
      return
    }
    setEditingDateId(task.id)
    setEditingDateValue(task.dueDate || selectedDate || todayIso)
  }

  function startEditTaskTitle(task: HouseholdTask) {
    setEditingDateId(null)
    if (editingTaskId === task.id) {
      setEditingTaskId(null)
      return
    }
    setEditingTaskId(task.id)
    setEditingTaskTitle(task.title)
    setEditingTaskTopicId(task.topicId ?? null)
  }

  async function handleSaveTaskTitle(event: FormEvent, id: number) {
    event.preventDefault()
    const cleanTitle = editingTaskTitle.trim()
    if (!cleanTitle) {
      return
    }
    const nextTopicId =
      editingTaskTopicId !== null && topics.some((t) => t.id === editingTaskTopicId)
        ? editingTaskTopicId
        : null
    if (isGuest) {
      const matchedTopic =
        nextTopicId !== null ? (topics.find((t) => t.id === nextTopicId) ?? null) : null
      onTasksChanged(
        tasks.map((t) =>
          t.id === id
            ? {
                ...t,
                title: cleanTitle,
                topicId: matchedTopic ? matchedTopic.id : null,
                topicName: matchedTopic ? matchedTopic.name : null,
              }
            : t,
        ),
      )
      setEditingTaskId(null)
      return
    }
    setTogglingId(id)
    onError('')
    try {
      await updateTask(id, cleanTitle, undefined, false, nextTopicId, true)
      setEditingTaskId(null)
      await refresh()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить дело')
    } finally {
      setTogglingId(null)
    }
  }

  function renderTaskRow(task: HouseholdTask, showDateBadge: boolean) {
    const badge = showDateBadge && task.dueDate ? formatCalendarBadge(task.dueDate, todayIso, task.done) : null
    const isEditingDate = editingDateId === task.id
    const isEditingTitle = editingTaskId === task.id
    return (
      <li key={task.id} className={task.done ? 'shopping-item is-bought task-row-wrap' : 'shopping-item task-row-wrap'}>
        <div className="task-row-main">
          <button
            type="button"
            className="shopping-check"
            disabled={togglingId === task.id}
            onClick={() => void handleToggle(task.id, task.done)}
          >
            <span className={task.done ? 'shopping-box is-checked' : 'shopping-box'} aria-hidden="true">
              {task.done ? <IconCheck /> : null}
            </span>
            <span className="shopping-item-copy">
              <span className="shopping-item-title">{task.title}</span>
              {task.topicName ? <span className="task-topic-badge">{task.topicName}</span> : null}
              {badge ? (
                <span className={`task-date-badge is-${badge.kind}`}>{badge.label}</span>
              ) : null}
              {task.createdBy ? <span className="shopping-meta">{task.createdBy}</span> : null}
            </span>
          </button>
          <button
            type="button"
            className={isEditingTitle ? 'task-action-btn is-active' : 'task-action-btn'}
            aria-label="Редактировать текст и тему дела"
            title="Редактировать"
            disabled={togglingId === task.id}
            onClick={() => startEditTaskTitle(task)}
          >
            <IconEdit />
          </button>
          <button
            type="button"
            className={isEditingDate ? 'task-action-btn is-active' : 'task-action-btn'}
            aria-label={task.dueDate ? 'Изменить дату' : 'Назначить дату (в календарь)'}
            title={task.dueDate ? 'Изменить или убрать дату' : 'Указать дату (перенести в календарь)'}
            disabled={togglingId === task.id}
            onClick={() => startEditDate(task)}
          >
            <IconCalendar />
          </button>
          <button
            type="button"
            className="shopping-del"
            aria-label="Удалить"
            disabled={togglingId === task.id}
            onClick={() => void handleDelete(task.id)}
          >
            <IconClose />
          </button>
        </div>
        {isEditingTitle ? (
          <form
            className="inline-edit-form"
            onSubmit={(event) => void handleSaveTaskTitle(event, task.id)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setEditingTaskId(null)
            }}
          >
            <input
              type="text"
              className="inline-edit-input"
              value={editingTaskTitle}
              disabled={togglingId === task.id}
              placeholder="Текст дела"
              autoFocus
              onChange={(event) => setEditingTaskTitle(event.target.value)}
            />
            {topics.length > 0 ? (
              <select
                className="task-topic-select is-compact"
                aria-label="Тема дела"
                value={editingTaskTopicId === null ? '' : String(editingTaskTopicId)}
                disabled={togglingId === task.id}
                onChange={(event) => {
                  const val = event.target.value
                  setEditingTaskTopicId(val ? Number(val) : null)
                }}
              >
                <option value="">Без темы</option>
                {topics.map((topic) => (
                  <option key={topic.id} value={String(topic.id)}>
                    {topic.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="submit"
              className="companion-pill is-accent"
              disabled={togglingId === task.id || !editingTaskTitle.trim()}
            >
              Сохранить
            </button>
            <button
              type="button"
              className="companion-pill"
              onClick={() => setEditingTaskId(null)}
            >
              Отмена
            </button>
          </form>
        ) : null}
        {isEditingDate ? (
          <div className="task-date-editor">
            <input
              type="date"
              className="task-date-input"
              value={editingDateValue}
              disabled={togglingId === task.id}
              onChange={(e) => setEditingDateValue(e.target.value)}
            />
            <button
              type="button"
              className="companion-pill is-accent"
              disabled={togglingId === task.id || !editingDateValue}
              onClick={() => void handleSaveDueDate(task.id, editingDateValue)}
            >
              Сохранить
            </button>
            {task.dueDate ? (
              <button
                type="button"
                className="companion-pill"
                disabled={togglingId === task.id}
                onClick={() => void handleSaveDueDate(task.id, null)}
              >
                В дела (без даты)
              </button>
            ) : null}
            <button
              type="button"
              className="companion-pill"
              onClick={() => setEditingDateId(null)}
            >
              Отмена
            </button>
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Компаньон</p>
          <h1>Дела и календарь</h1>
        </div>
        <ActorPicker users={users} selectedUserId={selectedUserId} onSelect={onSelectUser} />
      </header>

      <div className="segmented" role="tablist" aria-label="Раздел дел">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tasks'}
          className={tab === 'tasks' ? 'is-active' : undefined}
          onClick={() => setTab('tasks')}
        >
          Дела{allOpenUndated.length > 0 ? ` (${allOpenUndated.length})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'calendar'}
          className={tab === 'calendar' ? 'is-active' : undefined}
          onClick={() => setTab('calendar')}
        >
          Календарь{allOpenCalendar.length > 0 ? ` (${allOpenCalendar.length})` : ''}
        </button>
      </div>

      {topics.length > 0 || onOpenTopicsSettings ? (
        <div className="task-topics-bar" role="group" aria-label="Фильтр по темам дел">
          <button
            type="button"
            className={effectiveTopicFilter === 'all' ? 'task-topic-chip is-active' : 'task-topic-chip'}
            aria-pressed={effectiveTopicFilter === 'all'}
            onClick={() => handleSelectTopicFilter('all')}
          >
            Все{currentTabOpenTasks.length > 0 ? ` (${currentTabOpenTasks.length})` : ''}
          </button>
          {topics.map((topic) => {
            const count = currentTabOpenTasks.filter((t) => t.topicId === topic.id).length
            const active = effectiveTopicFilter === topic.id
            return (
              <button
                key={topic.id}
                type="button"
                className={active ? 'task-topic-chip is-active' : 'task-topic-chip'}
                aria-pressed={active}
                onClick={() => handleSelectTopicFilter(topic.id)}
              >
                {topic.name}
                {count > 0 ? ` (${count})` : ''}
              </button>
            )
          })}
          {currentTabHasNoTopic || effectiveTopicFilter === 'none' ? (
            <button
              type="button"
              className={effectiveTopicFilter === 'none' ? 'task-topic-chip is-active' : 'task-topic-chip'}
              aria-pressed={effectiveTopicFilter === 'none'}
              onClick={() => handleSelectTopicFilter('none')}
            >
              Без темы{currentTabOpenNoTopicCount > 0 ? ` (${currentTabOpenNoTopicCount})` : ''}
            </button>
          ) : null}
          {onOpenTopicsSettings ? (
            <button
              type="button"
              className="task-topic-chip is-manage"
              title="Настроить список тем в Настройках"
              onClick={onOpenTopicsSettings}
            >
              <IconGear className="task-topic-gear" />
              Темы
            </button>
          ) : null}
        </div>
      ) : null}

      {tab === 'tasks' ? (
        <article className="tile shopping-card">
          <div className="shopping-head">
            <div className="shopping-title-wrap">
              <span className={openUndated.length > 0 ? 'tile-icon is-on' : 'tile-icon'}>
                <IconCheck />
              </span>
              <div>
                <h3>
                  {effectiveTopicFilter === 'all'
                    ? 'Список дел'
                    : effectiveTopicFilter === 'none'
                      ? 'Дела · Без темы'
                      : `Дела · ${topics.find((t) => t.id === effectiveTopicFilter)?.name ?? 'Тема'}`}
                </h3>
                <p className="tile-meta">
                  {openUndated.length > 0
                    ? `Активных: ${openUndated.length}${doneUndated.length > 0 ? ` · выполнено: ${doneUndated.length}` : ''}`
                    : doneUndated.length > 0
                      ? `Всё выполнено (${doneUndated.length})`
                      : 'Дела без даты — если указать дату, дело попадёт в календарь'}
                </p>
              </div>
            </div>
            {doneUndated.length > 0 ? (
              <button
                type="button"
                className="companion-pill"
                disabled={busy}
                onClick={() => void handleClearDone('undated')}
              >
                Очистить выполненные
              </button>
            ) : null}
          </div>

          <form className="task-add-form" onSubmit={(e) => void handleAdd(e, taskDueDate)}>
            <input
              type="text"
              className="task-title-input"
              placeholder="Добавить дело (например, найти кейс для iPad)…"
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
            />
            {topics.length > 0 ? (
              <select
                className="task-topic-select"
                aria-label="Тема дела"
                value={draftTopicId === null ? '' : String(draftTopicId)}
                disabled={busy}
                onChange={(e) => setDraftTopicId(e.target.value ? Number(e.target.value) : null)}
              >
                <option value="">Без темы</option>
                {topics.map((topic) => (
                  <option key={topic.id} value={String(topic.id)}>
                    {topic.name}
                  </option>
                ))}
              </select>
            ) : null}
            <input
              type="date"
              className="task-date-input"
              aria-label="Дата (необязательно — если указать, попадёт в календарь)"
              title="Если указать дату, дело попадёт в календарь"
              value={taskDueDate}
              disabled={busy}
              onChange={(e) => setTaskDueDate(e.target.value)}
            />
            <button type="submit" className="companion-btn is-primary" disabled={busy || !draft.trim()}>
              <IconPlus className="btn-glyph" />
              {taskDueDate ? 'В календарь' : 'Добавить'}
            </button>
          </form>

          {undatedTasks.length === 0 ? (
            <p className="companion-empty">
              {effectiveTopicFilter === 'all'
                ? 'Список дел без даты пока пуст.'
                : 'В этой теме пока нет дел без даты.'}
            </p>
          ) : (
            <ul className="shopping-list">
              {openUndated.map((task) => renderTaskRow(task, false))}
              {doneUndated.map((task) => renderTaskRow(task, false))}
            </ul>
          )}
        </article>
      ) : (
        <div className="calendar-layout">
          <article className="tile calendar-card">
            <div className="calendar-nav">
              <button
                type="button"
                className="calendar-nav-btn"
                aria-label="Предыдущий месяц"
                onClick={() => shiftMonth(-1)}
              >
                ‹
              </button>
              <h3 className="calendar-month-label">
                {CALENDAR_MONTHS[viewMonth]} {viewYear}
              </h3>
              <button
                type="button"
                className="calendar-nav-btn"
                aria-label="Следующий месяц"
                onClick={() => shiftMonth(1)}
              >
                ›
              </button>
              <button type="button" className="companion-pill calendar-today-btn" onClick={jumpToday}>
                Сегодня
              </button>
            </div>

            <div className="calendar-weekdays" aria-hidden="true">
              {CALENDAR_WEEKDAYS.map((dayName) => (
                <span key={dayName}>{dayName}</span>
              ))}
            </div>

            <div className="calendar-grid">
              {monthCells.map((cell) => {
                const stats = tasksByDate[cell.iso]
                const isToday = cell.iso === todayIso
                const isSelected = cell.iso === selectedDate
                const hasOverdue = Boolean(stats && stats.open > 0 && cell.iso < todayIso)
                const hasOpen = Boolean(stats && stats.open > 0)
                const hasDoneOnly = Boolean(stats && stats.open === 0 && stats.done > 0)
                const cls = [
                  'calendar-day',
                  !cell.inMonth ? 'is-outside' : '',
                  isToday ? 'is-today' : '',
                  isSelected ? 'is-selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ')
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    className={cls}
                    aria-pressed={isSelected}
                    onClick={() => handlePickDay(cell.iso)}
                  >
                    <span className="calendar-day-num">{cell.day}</span>
                    {hasOpen || hasDoneOnly ? (
                      <span
                        className={
                          hasOverdue
                            ? 'calendar-dot is-overdue'
                            : hasOpen
                              ? 'calendar-dot is-open'
                              : 'calendar-dot is-done'
                        }
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                )
              })}
            </div>
          </article>

          <article className="tile shopping-card">
            <div className="shopping-head">
              <div className="shopping-title-wrap">
                <span className={visibleOpenCalendar.length > 0 ? 'tile-icon is-on' : 'tile-icon'}>
                  <IconCalendar />
                </span>
                <div>
                  <h3>
                    {selectedDate
                      ? formatFullDateHeading(selectedDate, todayIso)
                      : 'Запланированные дела'}
                  </h3>
                  <p className="tile-meta">
                    {visibleOpenCalendar.length > 0
                      ? `Активных: ${visibleOpenCalendar.length}${visibleDoneCalendar.length > 0 ? ` · выполнено: ${visibleDoneCalendar.length}` : ''}`
                      : visibleDoneCalendar.length > 0
                        ? `Всё выполнено (${visibleDoneCalendar.length})`
                        : selectedDate
                          ? 'На эту дату ничего не запланировано'
                          : 'Добавьте дело с датой — оно появится в календаре'}
                  </p>
                </div>
              </div>
              <div className="calendar-head-actions">
                {selectedDate ? (
                  <button
                    type="button"
                    className="companion-pill"
                    onClick={() => setSelectedDate(null)}
                  >
                    Все даты
                  </button>
                ) : null}
                {doneCalendar.length > 0 ? (
                  <button
                    type="button"
                    className="companion-pill"
                    disabled={busy}
                    onClick={() => void handleClearDone('dated')}
                  >
                    Очистить выполненные
                  </button>
                ) : null}
              </div>
            </div>

            <form className="task-add-form" onSubmit={(e) => void handleAdd(e, calendarDueDate)}>
              <input
                type="text"
                className="task-title-input"
                placeholder="Добавить дело с датой…"
                value={draft}
                disabled={busy}
                onChange={(e) => setDraft(e.target.value)}
              />
              {topics.length > 0 ? (
                <select
                  className="task-topic-select"
                  aria-label="Тема дела"
                  value={draftTopicId === null ? '' : String(draftTopicId)}
                  disabled={busy}
                  onChange={(e) => setDraftTopicId(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">Без темы</option>
                  {topics.map((topic) => (
                    <option key={topic.id} value={String(topic.id)}>
                      {topic.name}
                    </option>
                  ))}
                </select>
              ) : null}
              <input
                type="date"
                className="task-date-input"
                aria-label="Дата дела"
                required
                value={calendarDueDate}
                disabled={busy}
                onChange={(e) => {
                  setCalendarDueDate(e.target.value)
                  if (e.target.value && selectedDate) {
                    focusCalendarDate(e.target.value)
                  }
                }}
              />
              <button
                type="submit"
                className="companion-btn is-primary"
                disabled={busy || !draft.trim() || !calendarDueDate}
              >
                <IconPlus className="btn-glyph" />
                Добавить
              </button>
            </form>

            {visibleOpenCalendar.length === 0 && visibleDoneCalendar.length === 0 ? (
              <p className="companion-empty">
                {selectedDate
                  ? 'На выбранный день дел нет.'
                  : 'В календаре пока нет дел с датой.'}
              </p>
            ) : (
              <ul className="shopping-list">
                {visibleOpenCalendar.map((task) => renderTaskRow(task, !selectedDate))}
                {visibleDoneCalendar.map((task) => renderTaskRow(task, !selectedDate))}
              </ul>
            )}
          </article>
        </div>
      )}
    </div>
  )
}

export function HomeAgendaCard({
  tasks,
  todayIso,
  togglingId,
  onToggleTask,
  onOpenTasks,
}: {
  tasks: HouseholdTask[]
  todayIso?: string
  togglingId: number | null
  onToggleTask: (task: HouseholdTask) => void
  onOpenTasks: (tab: 'tasks' | 'calendar') => void
}) {
  const [fallbackToday] = useState(() => getTodayIso())
  const today = todayIso || fallbackToday
  const tomorrow = addDaysIso(today, 1)

  const openDated = tasks
    .filter((t) => !t.done && Boolean(t.dueDate))
    .slice()
    .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))
  const overdueTasks = openDated.filter((t) => (t.dueDate || '') < today)
  const todayTasks = openDated.filter((t) => t.dueDate === today)
  const tomorrowTasks = openDated.filter((t) => t.dueDate === tomorrow)
  const nextUpcoming = openDated.find((t) => (t.dueDate || '') > tomorrow) ?? null
  const openUndatedCount = tasks.filter((t) => !t.done && !t.dueDate).length

  const hasNearTasks = overdueTasks.length > 0 || todayTasks.length > 0 || tomorrowTasks.length > 0

  function renderAgendaItem(task: HouseholdTask, showShortDate: boolean) {
    return (
      <li key={task.id} className="home-agenda-item">
        <button
          type="button"
          className="home-agenda-check"
          disabled={togglingId === task.id}
          onClick={() => onToggleTask(task)}
        >
          <span className="home-agenda-box" aria-hidden="true" />
          <span className="home-agenda-copy">
            <span className="home-agenda-title">{task.title}</span>
            {task.topicName ? <span className="home-agenda-topic">{task.topicName}</span> : null}
            {showShortDate && task.dueDate ? (
              <span className="home-agenda-date-tag">{formatShortDueDate(task.dueDate, today)}</span>
            ) : null}
            {task.createdBy ? <span className="home-agenda-author">{task.createdBy}</span> : null}
          </span>
        </button>
      </li>
    )
  }

  return (
    <section className="block home-agenda-section" aria-label="Дела на сегодня и завтра">
      <div className="home-agenda-eyebrow-row">
        <h2>Сегодня и завтра</h2>
        <button
          type="button"
          className="home-agenda-link"
          onClick={() => onOpenTasks('calendar')}
        >
          Календарь ›
        </button>
      </div>
      <article className="tile home-agenda-card">
        <div className="home-agenda-body">
          {!hasNearTasks ? (
            <div className="home-agenda-empty">
              <span className="tile-icon home-agenda-empty-icon" aria-hidden="true">
                <IconCalendar />
              </span>
              <p className="home-agenda-empty-title">На сегодня и завтра дел нет</p>
              <p className="home-agenda-empty-sub">
                {formatShortDueDate(today, today)} – {formatShortDueDate(tomorrow, today)} свободно
              </p>
              {nextUpcoming && nextUpcoming.dueDate ? (
                <button
                  type="button"
                  className="home-agenda-upcoming"
                  onClick={() => onOpenTasks('calendar')}
                >
                  <span className="home-agenda-upcoming-label">
                    Далее · {formatShortDueDate(nextUpcoming.dueDate, today)}
                  </span>
                  <span className="home-agenda-upcoming-title">{nextUpcoming.title}</span>
                </button>
              ) : null}
            </div>
          ) : (
            <>
              {overdueTasks.length > 0 ? (
                <div className="home-agenda-group">
                  <div className="home-agenda-group-head is-overdue">
                    <span className="home-agenda-dot is-overdue" aria-hidden="true" />
                    <strong>Просрочено</strong>
                    <span className="home-agenda-count is-overdue">{overdueTasks.length}</span>
                  </div>
                  <ul className="home-agenda-list">
                    {overdueTasks.map((task) => renderAgendaItem(task, true))}
                  </ul>
                </div>
              ) : null}

              <div className="home-agenda-group">
                <div className="home-agenda-group-head is-today">
                  <span className="home-agenda-dot is-today" aria-hidden="true" />
                  <strong>Сегодня</strong>
                  <span className="home-agenda-day-label">{formatShortDueDate(today, today)}</span>
                  {todayTasks.length > 0 ? (
                    <span className="home-agenda-count">{todayTasks.length}</span>
                  ) : null}
                </div>
                {todayTasks.length > 0 ? (
                  <ul className="home-agenda-list">
                    {todayTasks.map((task) => renderAgendaItem(task, false))}
                  </ul>
                ) : (
                  <p className="home-agenda-none">Свободно</p>
                )}
              </div>

              <div className="home-agenda-group">
                <div className="home-agenda-group-head is-tomorrow">
                  <span className="home-agenda-dot is-tomorrow" aria-hidden="true" />
                  <strong>Завтра</strong>
                  <span className="home-agenda-day-label">{formatShortDueDate(tomorrow, today)}</span>
                  {tomorrowTasks.length > 0 ? (
                    <span className="home-agenda-count">{tomorrowTasks.length}</span>
                  ) : null}
                </div>
                {tomorrowTasks.length > 0 ? (
                  <ul className="home-agenda-list">
                    {tomorrowTasks.map((task) => renderAgendaItem(task, false))}
                  </ul>
                ) : (
                  <p className="home-agenda-none">Свободно</p>
                )}
              </div>
            </>
          )}
        </div>

        <div className="home-agenda-footer">
          {openUndatedCount > 0 ? (
            <button
              type="button"
              className="home-agenda-foot-btn"
              onClick={() => onOpenTasks('tasks')}
            >
              Без даты: {openUndatedCount}
            </button>
          ) : (
            <span className="home-agenda-foot-muted">Все дела в календаре</span>
          )}
          <button
            type="button"
            className="home-agenda-foot-btn is-accent"
            onClick={() => onOpenTasks('calendar')}
          >
            + Добавить
          </button>
        </div>
      </article>
    </section>
  )
}

export function NotesPage({
  users,
  selectedUserId,
  isGuest = false,
  onSelectUser,
  onAuthExpired,
  onError,
}: {
  users: FamilyUser[]
  selectedUserId?: number
  isGuest?: boolean
  onSelectUser: (id: number) => void
  onAuthExpired: () => void
  onError: (msg: string) => void
}) {
  const [demoNotes, setDemoNotes] = useState<IdeaNote[]>(() => (isGuest ? createGuestNotes() : []))
  const [notes, setNotes] = useState<IdeaNote[]>([])
  const [statusFilter, setStatusFilter] = useState<'all' | 'inbox' | 'archived'>('inbox')
  const [search, setSearch] = useState('')
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null)
  const [editingNoteTitle, setEditingNoteTitle] = useState('')
  const [editingNoteText, setEditingNoteText] = useState('')
  const [savingNoteId, setSavingNoteId] = useState<number | null>(null)
  const [expandedNoteIds, setExpandedNoteIds] = useState<Record<number, boolean>>({})
  const actorName = users.find((u) => u.id === selectedUserId)?.displayName ?? 'Гость'

  function toggleNoteExpanded(id: number) {
    setExpandedNoteIds((current) => ({ ...current, [id]: !current[id] }))
  }

  function filterGuestNotes(list: IdeaNote[], status: 'all' | 'inbox' | 'archived', query: string) {
    const q = query.trim().toLowerCase()
    return list.filter((note) => {
      if (status !== 'all' && note.status !== status) {
        return false
      }
      if (!q) {
        return true
      }
      return (
        note.title.toLowerCase().includes(q) ||
        note.rawText.toLowerCase().includes(q) ||
        note.tags.toLowerCase().includes(q)
      )
    })
  }

  async function load(nextStatus = statusFilter, nextQuery = search) {
    if (isGuest) {
      setNotes(filterGuestNotes(demoNotes, nextStatus, nextQuery))
      return
    }
    try {
      const data = await fetchNotes(nextStatus, nextQuery)
      setNotes(data)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось загрузить заметки')
    }
  }

  useEffect(() => {
    void load(statusFilter, search)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, isGuest])

  const visibleNotes = isGuest ? filterGuestNotes(demoNotes, statusFilter, search) : notes

  async function handleAdd(event: FormEvent) {
    event.preventDefault()
    const text = draft.trim()
    if (!text) {
      return
    }
    if (isGuest) {
      const tagMatches: string[] = []
      const tagRe = /#([a-zA-Zа-яА-ЯёЁ0-9_-]+)/g
      let match = tagRe.exec(text)
      while (match !== null) {
        tagMatches.push(match[1])
        match = tagRe.exec(text)
      }
      const title = text.replace(/#[a-zA-Zа-яА-ЯёЁ0-9_-]+/g, '').trim().slice(0, 48) || 'Новая идея (демо)'
      const tags = tagMatches.join(', ')
      const created: IdeaNote = {
        id: Date.now(),
        title,
        rawText: text,
        transcript: '',
        markdownBody: `---\ntags: [${tags}]\nsource: demo\n---\n\n# ${title}\n\n${text}`,
        tags,
        sourceType: 'demo',
        status: 'inbox',
        author: actorName,
        telegramMessageId: null,
        createdAt: new Date().toISOString(),
        processedAt: null,
      }
      setDemoNotes((current) => [created, ...current])
      setDraft('')
      return
    }
    setBusy(true)
    onError('')
    try {
      const created = await createNote(text, '', selectedUserId)
      setDraft('')
      setNotes((current) => [created, ...current])
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось сохранить заметку')
    } finally {
      setBusy(false)
    }
  }

  async function handleArchive(note: IdeaNote) {
    const nextStatus = note.status === 'archived' ? 'inbox' : 'archived'
    if (isGuest) {
      setDemoNotes((current) =>
        current.map((n) => (n.id === note.id ? { ...n, status: nextStatus } : n)),
      )
      return
    }
    try {
      const updated = await updateNoteStatus(note.id, nextStatus)
      setNotes((current) =>
        statusFilter === 'all'
          ? current.map((n) => (n.id === note.id ? updated : n))
          : current.filter((n) => n.id !== note.id),
      )
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить статус')
    }
  }

  async function handleDelete(id: number) {
    if (isGuest) {
      setDemoNotes((current) => current.filter((n) => n.id !== id))
      return
    }
    try {
      await deleteNote(id)
      setNotes((current) => current.filter((n) => n.id !== id))
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось удалить заметку')
    }
  }

  function startEditNote(note: IdeaNote) {
    if (editingNoteId === note.id) {
      setEditingNoteId(null)
      return
    }
    setExpandedNoteIds((current) => ({ ...current, [note.id]: true }))
    setEditingNoteId(note.id)
    setEditingNoteTitle(note.title)
    setEditingNoteText(note.rawText)
  }

  async function handleSaveNote(event: FormEvent, note: IdeaNote) {
    event.preventDefault()
    const cleanText = editingNoteText.trim()
    const cleanTitle = editingNoteTitle.trim()
    if (!cleanText) {
      return
    }
    if (isGuest) {
      const tagMatches: string[] = []
      const tagRe = /#([a-zA-Zа-яА-ЯёЁ0-9_-]+)/g
      let match = tagRe.exec(cleanText)
      while (match !== null) {
        tagMatches.push(match[1])
        match = tagRe.exec(cleanText)
      }
      const nextTitle = cleanTitle || cleanText.split(/\r?\n/)[0].slice(0, 69)
      const tags = tagMatches.join(', ')
      const updated: IdeaNote = {
        ...note,
        title: nextTitle,
        rawText: cleanText,
        tags,
        markdownBody: `---\ntags: [${tags}]\nsource: ${note.sourceType}\n---\n\n# ${nextTitle}\n\n${cleanText}`,
      }
      setDemoNotes((current) => current.map((n) => (n.id === note.id ? updated : n)))
      setEditingNoteId(null)
      return
    }
    setSavingNoteId(note.id)
    onError('')
    try {
      const updated = await updateNote(note.id, cleanTitle, cleanText)
      setNotes((current) => current.map((n) => (n.id === note.id ? updated : n)))
      setEditingNoteId(null)
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось обновить заметку')
    } finally {
      setSavingNoteId(null)
    }
  }

  async function copyMarkdown(note: IdeaNote) {
    try {
      await navigator.clipboard.writeText(note.markdownBody || note.rawText)
      setCopiedId(note.id)
      window.setTimeout(() => setCopiedId(null), 2000)
    } catch {
      onError('Буфер обмена недоступен в этом браузере')
    }
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Компаньон</p>
          <h1>Идеи и заметки</h1>
        </div>
        <ActorPicker users={users} selectedUserId={selectedUserId} onSelect={onSelectUser} />
      </header>

      <div className="segmented" role="tablist" aria-label="Фильтр заметок">
        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'inbox'}
          className={statusFilter === 'inbox' ? 'is-active' : undefined}
          onClick={() => setStatusFilter('inbox')}
        >
          Входящие
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'all'}
          className={statusFilter === 'all' ? 'is-active' : undefined}
          onClick={() => setStatusFilter('all')}
        >
          Все
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={statusFilter === 'archived'}
          className={statusFilter === 'archived' ? 'is-active' : undefined}
          onClick={() => setStatusFilter('archived')}
        >
          Архив
        </button>
      </div>

      <section className="block">
        <form className="note-composer" onSubmit={(event) => void handleAdd(event)}>
          <textarea
            rows={2}
            value={draft}
            disabled={busy}
            placeholder="Быстрая идея для умного дома… (поддерживаются #теги)"
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="note-composer-bar">
            <input
              type="search"
              className="note-search"
              value={search}
              placeholder="Поиск по заметкам…"
              onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void load(statusFilter, search)
                }
              }}
            />
            <button type="submit" className="companion-btn is-primary" disabled={busy || !draft.trim()}>
              <IconNote className="btn-glyph" />
              Сохранить
            </button>
          </div>
        </form>
      </section>

      <section className="block">
        {visibleNotes.length === 0 ? (
          <p className="settings-lead">
            Заметок пока нет. Кидайте идеи в топик Telegram «💡 Идеи» или добавляйте здесь — они сохранятся в
            PostgreSQL и экспортируются в Markdown.
          </p>
        ) : (
          <div className="notes-grid">
            {visibleNotes.map((note) => {
              const isEditing = editingNoteId === note.id
              const isExpanded = isEditing || Boolean(expandedNoteIds[note.id])
              return (
                <article
                  key={note.id}
                  className={isExpanded ? 'tile note-card is-expanded' : 'tile note-card is-collapsed'}
                >
                  {isEditing ? (
                    <form
                      className="note-edit-form"
                      onSubmit={(event) => void handleSaveNote(event, note)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') setEditingNoteId(null)
                      }}
                    >
                      <input
                        type="text"
                        className="note-edit-title"
                        value={editingNoteTitle}
                        disabled={savingNoteId === note.id}
                        placeholder="Заголовок (необязательно)"
                        onChange={(event) => setEditingNoteTitle(event.target.value)}
                      />
                      <textarea
                        rows={4}
                        className="note-edit-body"
                        value={editingNoteText}
                        disabled={savingNoteId === note.id}
                        placeholder="Текст заметки…"
                        autoFocus
                        onChange={(event) => setEditingNoteText(event.target.value)}
                      />
                      <div className="note-edit-actions">
                        <button
                          type="submit"
                          className="companion-pill is-accent"
                          disabled={savingNoteId === note.id || !editingNoteText.trim()}
                        >
                          Сохранить
                        </button>
                        <button
                          type="button"
                          className="companion-pill"
                          onClick={() => setEditingNoteId(null)}
                        >
                          Отмена
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="note-card-head-btn"
                        aria-expanded={isExpanded}
                        onClick={() => toggleNoteExpanded(note.id)}
                      >
                        <span className="note-card-title-wrap">
                          <h3>{note.title}</h3>
                        </span>
                        <span className="note-card-head-right">
                          <span className="history-badge">{note.sourceType}</span>
                          <span className="note-card-chevron" aria-hidden="true">
                            {isExpanded ? '▴' : '▾'}
                          </span>
                        </span>
                      </button>

                      <p
                        className={isExpanded ? 'note-body' : 'note-body is-clamped'}
                        onClick={!isExpanded ? () => toggleNoteExpanded(note.id) : undefined}
                      >
                        {note.rawText}
                      </p>

                      {note.tags ? (
                        <p className={isExpanded ? 'note-tags' : 'note-tags is-clamped'}>
                          {note.tags
                            .split(',')
                            .map((t) => t.trim())
                            .filter(Boolean)
                            .map((tag) => `#${tag}`)
                            .join(' ')}
                        </p>
                      ) : null}

                      {isExpanded ? (
                        <details className="spoiler">
                          <summary>Markdown</summary>
                          <pre className="note-md-pre">{note.markdownBody}</pre>
                        </details>
                      ) : null}

                      <div className="note-card-foot">
                        <span className="tile-meta">
                          {formatShortDateTime(note.createdAt)}
                          {note.author ? ` · ${note.author}` : ''}
                        </span>
                        <div className="note-card-actions">
                          <button
                            type="button"
                            className={isExpanded ? 'companion-pill' : 'companion-pill is-accent'}
                            onClick={() => toggleNoteExpanded(note.id)}
                          >
                            {isExpanded ? 'Свернуть' : 'Развернуть'}
                          </button>
                          <button type="button" className="companion-pill" onClick={() => startEditNote(note)}>
                            Править
                          </button>
                          {isExpanded ? (
                            <>
                              <button type="button" className="companion-pill" onClick={() => void copyMarkdown(note)}>
                                {copiedId === note.id ? 'Скопировано ✓' : 'Копировать MD'}
                              </button>
                              <button type="button" className="companion-pill" onClick={() => void handleArchive(note)}>
                                {note.status === 'archived' ? 'Вернуть' : 'В архив'}
                              </button>
                              <button
                                type="button"
                                className="companion-pill is-danger"
                                onClick={() => void handleDelete(note.id)}
                              >
                                Удалить
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    </>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

export function TaskTopicsSettingsCard({
  topics,
  isGuest = false,
  onTopicsChanged,
  onTasksRefresh,
  onAuthExpired,
  onError,
}: {
  topics: TaskTopic[]
  isGuest?: boolean
  onTopicsChanged: (next: TaskTopic[]) => void
  onTasksRefresh: () => void
  onAuthExpired: () => void
  onError: (msg: string) => void
}) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingName, setEditingName] = useState('')
  const [savingId, setSavingId] = useState<number | null>(null)

  async function reloadTopicsAndTasks() {
    const next = await fetchTaskTopics()
    onTopicsChanged(next)
    onTasksRefresh()
  }

  async function handleAdd(event: FormEvent) {
    event.preventDefault()
    const clean = draft.trim()
    if (!clean) {
      return
    }
    if (topics.some((t) => t.name.toLowerCase() === clean.toLowerCase())) {
      onError('Такая тема уже есть')
      return
    }
    if (isGuest) {
      const nextSort = topics.reduce((max, t) => Math.max(max, t.sortOrder), 0) + 10
      const created: TaskTopic = {
        id: Date.now(),
        name: clean,
        sortOrder: nextSort,
        createdAt: new Date().toISOString(),
      }
      onTopicsChanged([...topics, created])
      setDraft('')
      return
    }
    setBusy(true)
    onError('')
    try {
      await createTaskTopic(clean)
      setDraft('')
      await reloadTopicsAndTasks()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось добавить тему')
    } finally {
      setBusy(false)
    }
  }

  function startEdit(topic: TaskTopic) {
    if (editingId === topic.id) {
      setEditingId(null)
      return
    }
    setEditingId(topic.id)
    setEditingName(topic.name)
  }

  async function handleSaveRename(event: FormEvent, id: number) {
    event.preventDefault()
    const clean = editingName.trim()
    if (!clean) {
      return
    }
    if (topics.some((t) => t.id !== id && t.name.toLowerCase() === clean.toLowerCase())) {
      onError('Тема с таким названием уже существует')
      return
    }
    if (isGuest) {
      onTopicsChanged(topics.map((t) => (t.id === id ? { ...t, name: clean } : t)))
      setEditingId(null)
      return
    }
    setSavingId(id)
    onError('')
    try {
      await renameTaskTopic(id, clean)
      setEditingId(null)
      await reloadTopicsAndTasks()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось переименовать тему')
    } finally {
      setSavingId(null)
    }
  }

  async function handleDelete(id: number) {
    if (isGuest) {
      onTopicsChanged(topics.filter((t) => t.id !== id))
      if (editingId === id) {
        setEditingId(null)
      }
      return
    }
    setSavingId(id)
    onError('')
    try {
      await deleteTaskTopic(id)
      if (editingId === id) {
        setEditingId(null)
      }
      await reloadTopicsAndTasks()
    } catch (err) {
      if (err instanceof AuthRequiredError) {
        onAuthExpired()
        return
      }
      onError(err instanceof Error ? err.message : 'Не удалось удалить тему')
    } finally {
      setSavingId(null)
    }
  }

  return (
    <article className="tile topics-settings-card">
      <p className="topics-settings-lead">
        Темы для группировки дел и календаря. При удалении темы сами дела не удаляются — они переходят в «Без темы».
      </p>

      <form className="topics-add-form" onSubmit={(e) => void handleAdd(e)}>
        <input
          type="text"
          className="task-title-input"
          maxLength={64}
          placeholder="Новая тема (например, Авто, Дача, Подарки)…"
          value={draft}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button type="submit" className="companion-btn is-primary" disabled={busy || !draft.trim()}>
          <IconPlus className="btn-glyph" />
          Добавить
        </button>
      </form>

      {topics.length === 0 ? (
        <p className="companion-empty">Список тем пуст. Добавьте первую тему выше.</p>
      ) : (
        <ul className="topics-settings-list">
          {topics.map((topic) => {
            const isEditing = editingId === topic.id
            const isBusyRow = savingId === topic.id
            return (
              <li key={topic.id} className="topics-settings-item">
                {isEditing ? (
                  <form
                    className="topics-rename-form"
                    onSubmit={(e) => void handleSaveRename(e, topic.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingId(null)
                    }}
                  >
                    <input
                      type="text"
                      className="inline-edit-input"
                      maxLength={64}
                      value={editingName}
                      disabled={isBusyRow}
                      autoFocus
                      onChange={(e) => setEditingName(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="companion-pill is-accent"
                      disabled={isBusyRow || !editingName.trim()}
                    >
                      Сохранить
                    </button>
                    <button
                      type="button"
                      className="companion-pill"
                      onClick={() => setEditingId(null)}
                    >
                      Отмена
                    </button>
                  </form>
                ) : (
                  <div className="topics-settings-row">
                    <span className="topics-settings-name">{topic.name}</span>
                    <div className="topics-settings-actions">
                      <button
                        type="button"
                        className="task-action-btn"
                        aria-label={`Переименовать тему ${topic.name}`}
                        title="Переименовать"
                        disabled={isBusyRow}
                        onClick={() => startEdit(topic)}
                      >
                        <IconEdit />
                      </button>
                      <button
                        type="button"
                        className="shopping-del"
                        aria-label={`Удалить тему ${topic.name}`}
                        title="Удалить тему"
                        disabled={isBusyRow}
                        onClick={() => void handleDelete(topic.id)}
                      >
                        <IconClose />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </article>
  )
}
