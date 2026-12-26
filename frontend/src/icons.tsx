import type { ReactNode } from 'react'

type IconProps = { className?: string }

function Svg({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function IconHome(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 11.5 12 4l8 7.5" />
      <path d="M6.5 10.5V20h11V10.5" />
      <path d="M10 20v-6h4v6" />
    </Svg>
  )
}

export function IconLogout(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10 4.5H6.5A1.5 1.5 0 0 0 5 6v12a1.5 1.5 0 0 0 1.5 1.5H10" />
      <path d="M10 12h9" />
      <path d="m16 8.5 3.5 3.5L16 15.5" />
    </Svg>
  )
}

export function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 12.2 9.6 17 19 7.4" />
    </Svg>
  )
}

export function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 6l12 12" />
      <path d="M18 6 6 18" />
    </Svg>
  )
}

export function IconAlert(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 4.2 21.2 20.2H2.8L12 4.2Z" />
      <path d="M12 10.2v4.2" />
      <path d="M12 17.2v.2" />
    </Svg>
  )
}

export function IconGear(props: IconProps) {
  return (
    <svg className={props.className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M10.1 2.6h3.8l.4 2.2a7.4 7.4 0 0 1 1.8.8l2-1.1 2.7 2.7-1.1 2a7.4 7.4 0 0 1 .8 1.8l2.2.4v3.8l-2.2.4a7.4 7.4 0 0 1-.8 1.8l1.1 2-2.7 2.7-2-1.1a7.4 7.4 0 0 1-1.8.8l-.4 2.2h-3.8l-.4-2.2a7.4 7.4 0 0 1-1.8-.8l-2 1.1-2.7-2.7 1.1-2a7.4 7.4 0 0 1-.8-1.8L2.6 13.9v-3.8l2.2-.4a7.4 7.4 0 0 1 .8-1.8l-1.1-2 2.7-2.7 2 1.1a7.4 7.4 0 0 1 1.8-.8Zm1.9 6.2a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4Z"
      />
    </svg>
  )
}

export function IconBulb(props: IconProps) {
  return (
    <svg className={props.className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 3a7 7 0 0 0-4.2 12.6c.6.5 1.2 1.4 1.4 2.2h5.6c.2-.8.8-1.7 1.4-2.2A7 7 0 0 0 12 3Zm-2.3 16.2h4.6v.8a1.5 1.5 0 0 1-1.5 1.5h-1.6a1.5 1.5 0 0 1-1.5-1.5Zm.4 2.8h3.8c.3 0 .5.2.5.5s-.2.5-.5.5h-3.8c-.3 0-.5-.2-.5-.5s.2-.5.5-.5Z" />
    </svg>
  )
}

export function IconLightsOff(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7 3.2v2.4" />
      <path d="M4.8 5.6h4.4l-1 2H5.8L4.8 5.6Z" />
      <path d="M5.4 7.6h3.2c.7 1.2.7 2.6 0 3.6H5.4c-.7-1-.7-2.4 0-3.6Z" />
      <path d="M17 3.2v2.4" />
      <path d="M14.8 5.6h4.4l-1 2h-2.4L14.8 5.6Z" />
      <path d="M15.4 7.6h3.2c.7 1.2.7 2.6 0 3.6h-3.2c-.7-1-.7-2.4 0-3.6Z" />
      <path d="M4.4 19.4 19.6 4.6" />
    </Svg>
  )
}

export function IconThermo(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10 14.2V6.5a2 2 0 1 1 4 0v7.7" />
      <path d="M12 17.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8Z" />
      <path d="M12 8.2v7.6" />
    </Svg>
  )
}

export function IconDrop(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.5s6 6.2 6 10.2a6 6 0 1 1-12 0C6 9.7 12 3.5 12 3.5Z" />
    </Svg>
  )
}

export function IconCo2(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8.2 16.5a3.2 3.2 0 0 1 .4-6.4 4.2 4.2 0 0 1 8.1 1.1 2.8 2.8 0 0 1 .5 5.3H8.2Z" />
    </Svg>
  )
}

export function IconSun(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="3.4" />
      <path d="M12 3.6v1.8M12 18.6v1.8M4.8 4.8l1.3 1.3M17.9 17.9l1.3 1.3M3.6 12h1.8M18.6 12h1.8M4.8 19.2l1.3-1.3M17.9 6.1l1.3-1.3" />
    </Svg>
  )
}

export function IconMoon(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M16.4 13.8A6.2 6.2 0 0 1 10 5.4 6.4 6.4 0 1 0 16.4 13.8Z" />
    </Svg>
  )
}

export function IconSunrise(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 18h16" />
      <path d="M6.4 15.2a5.6 5.6 0 0 1 11.2 0" />
      <path d="M12 4.4v4.2" />
      <path d="M8.4 7.2 12 8.6l3.6-1.4" />
    </Svg>
  )
}

export function IconSunset(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 18h16" />
      <path d="M6.4 15.2a5.6 5.6 0 0 1 11.2 0" />
      <path d="M12 8.6V4.4" />
      <path d="M8.4 7.2 12 5.8l3.6 1.4" />
    </Svg>
  )
}

export function IconRain(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7.2 10.2a4.4 4.4 0 0 1 8.4-1.4A3.4 3.4 0 0 1 17 16.2H7.6a3.2 3.2 0 0 1-.4-6Z" />
      <path d="M9.2 18.4 8 21.2M12.4 18.4 11.2 21.2M15.6 18.4 14.4 21.2" />
    </Svg>
  )
}

export function IconLux(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="3" />
      <path d="M5 12h2M17 12h2M12 5v2M12 17v2" />
      <path d="M7.2 7.2l1.4 1.4M15.4 15.4l1.4 1.4M16.8 7.2l-1.4 1.4M8.6 15.4l-1.4 1.4" />
    </Svg>
  )
}

export function IconSound(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 10v4h3.2L12 18V6L7.7 10H4.5Z" />
      <path d="M15.2 9.2a3.4 3.4 0 0 1 0 5.6" />
      <path d="M17.6 7a6 6 0 0 1 0 10" />
    </Svg>
  )
}

export function IconMotion(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="9" cy="6.4" r="1.6" />
      <path d="M7.6 9.2 6 14.5l2.4 1.1 1-3.4 2 2.4v4.4" />
      <path d="M11.4 11.4 14 9.6l3.4 1.2" />
      <path d="M16.6 6.2h3.2M16.6 9h3.2M16.6 11.8h3.2" />
    </Svg>
  )
}

export function IconFloor(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 18h16" />
      <path d="M6 15.4c1.6-1.6 3.2-1.6 4.8 0s3.2 1.6 4.8 0 3.2-1.6 4.4 0" />
      <path d="M6 12c1.6-1.6 3.2-1.6 4.8 0s3.2 1.6 4.8 0 3.2-1.6 4.4 0" />
    </Svg>
  )
}

export function IconWall(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="5" y="4.5" width="14" height="15" rx="1.4" />
      <path d="M5 10h14M12 4.5v15" />
    </Svg>
  )
}

export function IconRadiator(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 7h14" />
      <path d="M7 7v11M10 7v11M13 7v11M16 7v11M19 7v11" />
      <path d="M5 18h14" />
    </Svg>
  )
}

export function IconValve(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 12h8" />
      <path d="M12 8v8" />
      <circle cx="12" cy="12" r="2.4" />
      <path d="M5 8.5V15.5M19 8.5V15.5" />
      <path d="M5 12H3.5M19 12h1.5" />
    </Svg>
  )
}

export function IconLeak(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.8s5.4 5.6 5.4 9.2a5.4 5.4 0 1 1-10.8 0C6.6 9.4 12 3.8 12 3.8Z" />
      <path d="M10.2 13.2h3.6M12 11.6v3.4" />
    </Svg>
  )
}

export function IconMeter(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="13" r="7" />
      <path d="M12 13 15.2 9.2" />
      <path d="M8.2 6.4 9.4 8M15.8 6.4 14.6 8" />
    </Svg>
  )
}

export function IconShield(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.5 19 6.2v5.6c0 4.2-2.9 7.2-7 8.7-4.1-1.5-7-4.5-7-8.7V6.2L12 3.5Z" />
    </Svg>
  )
}

export function IconBattery(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="7" width="14.5" height="10" rx="1.6" />
      <path d="M18 10.2h1.8v3.6H18" />
      <path d="M6.4 10.2v3.6M9.4 10.2v3.6M12.4 10.2v3.6" />
    </Svg>
  )
}

export function IconPlug(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M9 7.2V4.6M15 7.2V4.6" />
      <path d="M7.4 7.2h9.2v5.2a4.6 4.6 0 0 1-9.2 0Z" />
      <path d="M12 16.8V20" />
    </Svg>
  )
}

export function IconBolt(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13.2 3.4 6.8 13.2h4.4l-1.2 7.4 7.2-10.4h-4.6Z" />
    </Svg>
  )
}

export function IconFan(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="1.6" />
      <path d="M12 10.2c3.6-4.8 7.6-2.4 5.4 2.2" />
      <path d="M13.4 13.1c3.8 3.2 1.2 7.2-2.4 5.2" />
      <path d="M10.6 12.2C6.2 14.8 4.8 9.8 9.2 8.4" />
    </Svg>
  )
}

export function IconWind(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 10h10a2.5 2.5 0 1 0-2.5-2.5" />
      <path d="M4 14h13a2.5 2.5 0 1 1-2.5 2.5" />
      <path d="M4 18h7a2 2 0 1 1-2 2" />
    </Svg>
  )
}

export function IconGas(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 20.2c3.2 0 5.4-2 5.4-4.8 0-2.6-1.8-4.2-3.2-5.6-.7-.7-1.2-1.5-1.2-2.4 0 1.6-1 2.6-2 3.5C9.4 12 8 13.4 8 15.4c0 2.8 2.2 4.8 4 4.8Z" />
      <path d="M10.4 8.4c.4-1.2 1-2.2 1.6-3.2" />
    </Svg>
  )
}

export function IconVacuum(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="13" r="7" />
      <circle cx="12" cy="13" r="2.2" />
      <path d="M8 7.2 9.2 5.2h5.6L16 7.2" />
    </Svg>
  )
}

export function IconCart(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 5h2.2l2.1 10.2a1.4 1.4 0 0 0 1.4 1.1h8.2a1.4 1.4 0 0 0 1.3-1l1.5-6.3H6.6" />
      <circle cx="9.6" cy="19.4" r="1.2" />
      <circle cx="16.8" cy="19.4" r="1.2" />
    </Svg>
  )
}

export function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 7h15" />
      <path d="M9.2 7V5.2A1.2 1.2 0 0 1 10.4 4h3.2a1.2 1.2 0 0 1 1.2 1.2V7" />
      <path d="M6.8 7 7.6 19a1.5 1.5 0 0 0 1.5 1.4h5.8a1.5 1.5 0 0 0 1.5-1.4L17.2 7" />
      <path d="M10.2 11v5.5M13.8 11v5.5" />
    </Svg>
  )
}

export function IconNote(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 4.5h9.5L19 8v11.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-13.5A1.5 1.5 0 0 1 6.5 4.5Z" />
      <path d="M15 4.5V8.5h4" />
      <path d="M8.5 12h7M8.5 15.5h5" />
    </Svg>
  )
}

export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  )
}

export function IconHistory(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9" />
      <path d="M4.5 4.8V9h4.2" />
      <path d="M12 8v4.2l2.8 1.6" />
    </Svg>
  )
}

export function IconMic(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="9" y="3.5" width="6" height="10.5" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0" />
      <path d="M12 18v3M8.8 21h6.4" />
    </Svg>
  )
}

export function IconRefresh(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9" />
      <path d="M19.5 4.8V9h-4.2" />
    </Svg>
  )
}

export function IconCalendar(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="5.5" width="17" height="15" rx="2.2" />
      <path d="M3.5 10h17M8 3.5v4M16 3.5v4" />
    </Svg>
  )
}

export function IconSparkles(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3.5 13.7 8.8 19 10.5l-5.3 1.7L12 17.5l-1.7-5.3L5 10.5l5.3-1.7Z" />
      <path d="M18.5 15.5 19.3 17.7 21.5 18.5 19.3 19.3 18.5 21.5 17.7 19.3 15.5 18.5 17.7 17.7Z" />
    </Svg>
  )
}

export function IconEdit(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M16.5 4.5a2.1 2.1 0 0 1 3 3L8.5 18.5l-4 1 1-4Z" />
      <path d="m14 7 3 3" />
    </Svg>
  )
}

export function IconDesktop(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="4.5" width="17" height="11.5" rx="2" />
      <path d="M9 19.5h6M12 16v3.5" />
    </Svg>
  )
}
