import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadEnv } from './load-env.mjs'

loadEnv()

if (!process.env.MQTT_HOST && process.env.WIRENBOARD_HOST) {
  process.env.MQTT_HOST = process.env.WIRENBOARD_HOST
}
if (!process.env.MQTT_PORT && process.env.WIRENBOARD_MQTT_PORT) {
  process.env.MQTT_PORT = process.env.WIRENBOARD_MQTT_PORT
}
if (!process.env.SPRING_DATASOURCE_URL && process.env.POSTGRES_DB) {
  const port = process.env.POSTGRES_LOCAL_PORT || '5432'
  process.env.SPRING_DATASOURCE_URL = `jdbc:postgresql://127.0.0.1:${port}/${process.env.POSTGRES_DB}`
}
if (!process.env.SPRING_DATASOURCE_USERNAME && process.env.POSTGRES_USER) {
  process.env.SPRING_DATASOURCE_USERNAME = process.env.POSTGRES_USER
}
if (!process.env.SPRING_DATASOURCE_PASSWORD && process.env.POSTGRES_PASSWORD) {
  process.env.SPRING_DATASOURCE_PASSWORD = process.env.POSTGRES_PASSWORD
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const jar = path.join(root, 'backend', 'command-api', 'target', 'command-api-0.1.0.jar')
if (!fs.existsSync(jar)) {
  console.error(
    `No JAR at ${jar}\nBuild with Maven, or leave COMMAND_API_PROXY pointed at the Pi (:8081) for local UI.`,
  )
  process.exit(1)
}
const child = spawn(
  'java',
  ['-jar', jar, '--mqtt.client-id=sablab-command-api-pc'],
  { stdio: 'inherit', env: process.env, cwd: root },
)
child.on('exit', (code) => process.exit(code ?? 1))
