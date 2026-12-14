import { useEffect, useState } from 'react'
import type { SensorState, Snapshot } from './api'

/** Синхронизировано с картой скоростей в wirenboard/wb-rules-modules/sablab-ventilation.js:
 *  <= 950 ppm -> норма (скорость 1–2, без уведомлений)
 *  951..1100  -> предупреждение (скорость 3, жёлтый + «!»)
 *  > 1100     -> тревога (скорость 4–5, красный + «!»)
 */
export const AIR_WARN_PPM = 951
export const AIR_ALARM_PPM = 1101

export type AirLevel = 'ok' | 'warn' | 'alarm'
export type AlertId = 'offline' | 'leak' | 'gas' | 'air'

/**
 * First time this UI session saw the alert go active.
 * Not shown yet. Replace with MQTT / Command API `lastChanged` when the snapshot
 * carries timestamps from Wiren Board.
 */
export type AlertStartedAt = Partial<Record<AlertId, string>>

export function readPpm(sensor?: SensorState) {
  if (!sensor || sensor.value === '') {
    return null
  }
  const numeric = Number(sensor.value)
  return Number.isFinite(numeric) ? numeric : null
}

export function airLevelFromPpm(ppm: number | null): AirLevel {
  if (ppm == null) {
    return 'ok'
  }
  if (ppm >= AIR_ALARM_PPM) {
    return 'alarm'
  }
  if (ppm >= AIR_WARN_PPM) {
    return 'warn'
  }
  return 'ok'
}

export function houseAir(snapshot: Snapshot | null) {
  const bed = readPpm(snapshot?.sensors['bed-co2'])
  const liv = readPpm(snapshot?.sensors['liv-co2'])
  const ppm = bed == null ? liv : liv == null ? bed : Math.max(bed, liv)
  return { ppm, level: airLevelFromPpm(ppm) }
}

export function useAlertStartedAt(active: Record<AlertId, boolean>): AlertStartedAt {
  const [startedAt, setStartedAt] = useState<AlertStartedAt>({})

  useEffect(() => {
    setStartedAt((current) => {
      let changed = false
      const next: AlertStartedAt = { ...current }
      const ids: AlertId[] = ['offline', 'leak', 'gas', 'air']
      for (const id of ids) {
        if (active[id]) {
          if (!next[id]) {
            next[id] = new Date().toISOString()
            changed = true
          }
        } else if (next[id]) {
          delete next[id]
          changed = true
        }
      }
      return changed ? next : current
    })
  }, [active.offline, active.leak, active.gas, active.air])

  return startedAt
}
