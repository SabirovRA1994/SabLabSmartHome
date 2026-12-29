import { useEffect, useState } from 'react'
import { type CycleColor, type CycleState } from './api'

const WEEK_META: Array<{ week: number; color: CycleColor; label: string }> = [
  { week: 1, color: 'red', label: '1 нед.' },
  { week: 2, color: 'green', label: '2 нед.' },
  { week: 3, color: 'blue', label: '3 нед.' },
  { week: 4, color: 'orange', label: '4 нед.' },
]

function formatRuDate(iso?: string | null): string {
  if (!iso) {
    return '—'
  }
  const parts = iso.split('-')
  if (parts.length !== 3) {
    return iso
  }
  return `${parts[2]}.${parts[1]}.${parts[0]}`
}

function formatRuShortDate(iso?: string | null): string {
  if (!iso) {
    return '—'
  }
  const parts = iso.split('-')
  if (parts.length !== 3) {
    return iso
  }
  return `${parts[2]}.${parts[1]}`
}

function addDaysIso(iso: string, days: number): string {
  const parts = iso.split('-').map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return iso
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days))
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatEntryBadge(
  entry: CycleState['entries'][number],
  index: number,
  total: number,
  today: string,
): string {
  if (entry.startDate > today) {
    return 'откорректированная'
  }
  const isOldest = index === total - 1
  if (total === 1) {
    return 'стартовая'
  }
  if (isOldest) {
    return entry.lengthDays ? `стартовая · ${entry.lengthDays} дн.` : 'стартовая'
  }
  if (index === 0) {
    return 'откорректированная'
  }
  return entry.lengthDays ? `${entry.lengthDays} дн.` : 'откорректированная'
}

export function CycleIndicatorDot({
  state,
  onClick,
  className,
}: {
  state: CycleState
  onClick: () => void
  className?: string
}) {
  const color = state.color || 'none'
  return (
    <button
      type="button"
      className={className ? `cycle-dot-btn ${className}` : 'cycle-dot-btn'}
      aria-label="Индикатор цикла"
      title={
        state.weekNumber && state.dayOfCycle
          ? `Неделя ${state.weekNumber} · день ${state.dayOfCycle}`
          : 'Настроить индикатор'
      }
      onClick={onClick}
    >
      <span className={`cycle-dot is-${color}`} aria-hidden="true" />
    </button>
  )
}

export function CycleTrackerModal({
  state,
  busy,
  onAddEntry,
  onDeleteEntry,
  onUpdateSettings,
  onClose,
}: {
  state: CycleState
  busy: boolean
  onAddEntry: (startDate?: string) => Promise<void>
  onDeleteEntry: (id: number) => Promise<void>
  onUpdateSettings: (input: {
    cycleLengthDays?: number
    indicatorVisible?: boolean
  }) => Promise<void>
  onClose: () => void
}) {
  const [draftDate, setDraftDate] = useState<string | null>(null)

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const hasCycle = Boolean(state.lastStartDate && state.dayOfCycle && state.weekNumber)
  const dateValue = draftDate ?? state.lastStartDate ?? state.today
  const maxSelectableDate = hasCycle ? addDaysIso(state.today, 14) : state.today
  const isDateChanged = Boolean(
    dateValue && (dateValue !== state.lastStartDate || state.autoRolled),
  )
  const upcoming = state.upcomingDates ?? []
  const recentEntries = state.entries.slice(0, 6)

  return (
    <div className="modal-scrim" role="presentation" onClick={onClose}>
      <div
        className="device-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Цикл"
        onClick={(event) => event.stopPropagation()}
      >
        <article className="tile tile-room floors-card cycle-modal">
          <div className="room-head floors-head">
            <span className="tile-icon cycle-modal-icon">
              <span className={`cycle-dot is-lg is-${state.color}`} aria-hidden="true" />
            </span>
            <h3>Цикл</h3>
            <button
              type="button"
              className="lights-sheet-close"
              aria-label="Закрыть"
              onClick={onClose}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          <div className="cycle-summary">
            {hasCycle ? (
              <>
                <div className="cycle-summary-top">
                  <strong className="cycle-phase-title">
                    Неделя {state.weekNumber} из 4
                  </strong>
                  <span className="cycle-day-pill">
                    {state.overdueDays > 0
                      ? `День ${state.dayOfCycle} (+${state.overdueDays} дн.)`
                      : `День ${state.dayOfCycle} из ${state.cycleLengthDays}`}
                  </span>
                </div>
                <div className="cycle-weeks-bar" role="img" aria-label={`Неделя ${state.weekNumber} из 4`}>
                  {WEEK_META.map((item) => {
                    const active = state.weekNumber === item.week
                    return (
                      <div
                        key={item.week}
                        className={
                          active
                            ? `cycle-week-seg is-${item.color} is-active`
                            : `cycle-week-seg is-${item.color}`
                        }
                      >
                        <span className={`cycle-dot is-sm is-${item.color}`} aria-hidden="true" />
                        <span>{item.label}</span>
                      </div>
                    )
                  })}
                </div>
                <p className="cycle-meta-line">
                  Текущий старт: <strong>{formatRuDate(state.lastStartDate)}</strong>
                  {state.autoRolled ? (
                    <span className="cycle-auto-tag">авто по плану</span>
                  ) : null}
                  {state.averageLengthDays ? (
                    <>
                      {' · '}средний: <strong>{state.averageLengthDays} дн.</strong>
                    </>
                  ) : null}
                </p>
                {upcoming.length > 0 ? (
                  <div className="cycle-upcoming-row">
                    <span className="cycle-upcoming-label">План далее:</span>
                    <div className="cycle-upcoming-chips">
                      {upcoming.map((iso, idx) => (
                        <span
                          key={iso}
                          className={idx === 0 ? 'cycle-upcoming-chip is-next' : 'cycle-upcoming-chip'}
                        >
                          {formatRuShortDate(iso)}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <p className="cycle-empty-note">
                  Укажите стартовую дату — дальше плановая дата будет подхватываться автоматически, и её всегда можно скорректировать в настройках ниже.
                </p>
                <div className="cycle-weeks-bar" aria-hidden="true">
                  {WEEK_META.map((item) => (
                    <div key={item.week} className={`cycle-week-seg is-${item.color}`}>
                      <span className={`cycle-dot is-sm is-${item.color}`} />
                      <span>{item.label}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          {state.lastStartDate !== state.today ? (
            <button
              type="button"
              className="companion-btn is-primary cycle-today-btn"
              disabled={busy}
              onClick={() => void onAddEntry(state.today).then(() => setDraftDate(null))}
            >
              Сдвинуть начало на сегодня ({formatRuShortDate(state.today)})
            </button>
          ) : null}

          <details className="cycle-settings-spoiler" open={!hasCycle}>
            <summary className="cycle-settings-summary">
              <span>Настройки</span>
              <span className="cycle-settings-hint">Дата · длина · история</span>
            </summary>

            <div className="cycle-settings-body">
              <form
                className="cycle-date-form"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!dateValue) {
                    return
                  }
                  void onAddEntry(dateValue).then(() => setDraftDate(null))
                }}
              >
                <label className="cycle-date-label">
                  <span>
                    {hasCycle
                      ? 'Дата начала текущего цикла (изменение перестроит план)'
                      : 'Стартовая дата цикла'}
                  </span>
                  <input
                    type="date"
                    className="cycle-date-input"
                    value={dateValue}
                    max={maxSelectableDate}
                    disabled={busy}
                    onChange={(event) => setDraftDate(event.target.value)}
                  />
                </label>
                <button
                  type="submit"
                  className="companion-btn is-primary"
                  disabled={busy || !dateValue || (!isDateChanged && hasCycle)}
                >
                  Сохранить
                </button>
              </form>

              <div className="cycle-settings-row">
                <div className="cycle-length-control">
                  <span className="cycle-control-label">Длина цикла</span>
                  <div className="cycle-stepper">
                    <button
                      type="button"
                      className="companion-pill"
                      aria-label="Уменьшить длину цикла"
                      disabled={busy || state.cycleLengthDays <= 21}
                      onClick={() =>
                        void onUpdateSettings({ cycleLengthDays: state.cycleLengthDays - 1 })
                      }
                    >
                      −
                    </button>
                    <strong className="cycle-length-val">{state.cycleLengthDays} дн.</strong>
                    <button
                      type="button"
                      className="companion-pill"
                      aria-label="Увеличить длину цикла"
                      disabled={busy || state.cycleLengthDays >= 45}
                      onClick={() =>
                        void onUpdateSettings({ cycleLengthDays: state.cycleLengthDays + 1 })
                      }
                    >
                      +
                    </button>
                    {state.averageLengthDays && state.averageLengthDays !== state.cycleLengthDays ? (
                      <button
                        type="button"
                        className="companion-pill"
                        disabled={busy}
                        onClick={() =>
                          void onUpdateSettings({ cycleLengthDays: state.averageLengthDays ?? 28 })
                        }
                      >
                        Средн. ({state.averageLengthDays})
                      </button>
                    ) : null}
                  </div>
                </div>

                <button
                  type="button"
                  className={state.indicatorVisible ? 'task-topic-chip is-active' : 'task-topic-chip'}
                  aria-pressed={state.indicatorVisible}
                  disabled={busy}
                  onClick={() =>
                    void onUpdateSettings({ indicatorVisible: !state.indicatorVisible })
                  }
                >
                  Точка на главной: {state.indicatorVisible ? 'Вкл' : 'Выкл'}
                </button>
              </div>

              {recentEntries.length > 0 ? (
                <div className="cycle-history">
                  <p className="cycle-history-title">Зафиксированные даты</p>
                  <ul className="cycle-history-list">
                    {recentEntries.map((entry, idx) => (
                      <li key={entry.id} className="cycle-history-item">
                        <span>{formatRuDate(entry.startDate)}</span>
                        <span className="cycle-history-len">
                          {formatEntryBadge(entry, idx, state.entries.length, state.today)}
                        </span>
                        <button
                          type="button"
                          className="shopping-del"
                          aria-label={`Удалить запись от ${formatRuDate(entry.startDate)}`}
                          disabled={busy}
                          onClick={() => void onDeleteEntry(entry.id)}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </details>
        </article>
      </div>
    </div>
  )
}

export function CycleSettingsCard({
  state,
  busy,
  onToggleVisible,
  onOpenModal,
}: {
  state: CycleState | null
  busy: boolean
  onToggleVisible: (next: boolean) => void
  onOpenModal: () => void
}) {
  const visible = state?.indicatorVisible ?? true
  const color = state?.color ?? 'none'
  const summary =
    state && state.weekNumber && state.dayOfCycle
      ? `Неделя ${state.weekNumber} из 4 · день ${state.dayOfCycle} из ${state.cycleLengthDays}`
      : 'Дата начала не задана'

  return (
    <article className="tile room-picker-card">
      <div className="room-picker-head">
        <span className="tile-icon cycle-modal-icon">
          <span className={`cycle-dot is-lg is-${color}`} aria-hidden="true" />
        </span>
        <div>
          <h3>Индикатор цикла</h3>
          <p className="tile-meta">{summary} · скрыт в гостевом режиме</p>
        </div>
      </div>
      <div className="room-picker-chips">
        <button
          type="button"
          className={visible ? 'task-topic-chip is-active' : 'task-topic-chip'}
          aria-pressed={visible}
          disabled={busy || !state}
          onClick={() => onToggleVisible(!visible)}
        >
          Точка на главной: {visible ? 'Вкл' : 'Выкл'}
        </button>
        <button
          type="button"
          className="task-topic-chip"
          disabled={!state}
          onClick={onOpenModal}
        >
          Открыть календарь ›
        </button>
      </div>
    </article>
  )
}
