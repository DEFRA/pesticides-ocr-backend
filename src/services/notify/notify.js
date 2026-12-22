import { config } from '#/config.js'
import { createLogger } from '#/common/helpers/logging/logger.js'
import { NotifyClient } from 'notifications-node-client'
import axios from 'axios'
import { HttpsProxyAgent } from 'https-proxy-agent'

const notifyConfig = config.get('notify')
const logger = createLogger()

let client

// A Notify key looks like `<name>-<uuid>-<uuid>`. Say whether the configured
// one has that shape, and how long it is, without logging any of it. This shows
// a truncated key or one pasted with a trailing space or newline.
const NOTIFY_KEY_PATTERN = /^.+-[\da-f-]{36}-[\da-f-]{36}$/i

function describeApiKey(apiKey) {
  return {
    apiKeyLength: apiKey.length,
    apiKeyHasWhitespace: /\s/.test(apiKey),
    apiKeyLooksValid: NOTIFY_KEY_PATTERN.test(apiKey)
  }
}

function getClient() {
  if (!client) {
    if (!notifyConfig.apiKey) {
      throw new Error('No Notify API key configured')
    }

    logger.info(describeApiKey(notifyConfig.apiKey), 'Notify client created')
    client = new NotifyClient(notifyConfig.apiKey)

    // In CDP the only way out is the proxy. Rather than rely on axios's own
    // env-var proxying (which sent TLS straight to the proxy and failed with
    // EPROTO) or on global-agent patching, give the Notify client an axios
    // instance with an explicit CONNECT tunnel and axios's proxying off.
    const proxyUrl = config.get('httpProxy')
    if (proxyUrl) {
      client.setClient(
        axios.create({
          proxy: false,
          httpsAgent: new HttpsProxyAgent(proxyUrl)
        })
      )
    }
  }

  return client
}

// What sendEmail rejects with. It carries Notify's status and error list but
// not the client's error, whose request config holds the email address and
// personalisation and would end up in any log the caller writes.
export class NotifySendError extends Error {
  constructor({ templateName, status, code, errors }) {
    super(`Notify failed to send '${templateName}' email`)
    this.name = 'NotifySendError'
    this.status = status
    this.code = code
    this.errors = errors
  }
}

// A Notify rejection has response.data.errors, a list of { error, message }.
// A network error or timeout has no response at all.
function describeFailure(templateName, error) {
  const errors = Object.values(error.response?.data?.errors ?? {}).map(
    ({ error: type, message }) => ({ error: type, message })
  )
  return {
    templateName,
    status: error.response?.status,
    code: error.code,
    // e.g. 'write EPROTO ... wrong version number'. No address or personalisation.
    reason: error.message,
    errors
  }
}

// The same details as one line. They are also in the log's fields, but a log
// pipeline can drop fields, and without them nobody can tell why Notify failed.
function failureSummary({ templateName, status, code, reason, errors }) {
  const reasons = errors.map(({ error, message }) => `${error}: ${message}`)
  return [
    `template=${templateName}`,
    `status=${status ?? 'none'}`,
    `code=${code ?? 'none'}`,
    `reason=${reason ?? 'none'}`,
    `errors=[${reasons.join('; ')}]`
  ].join(' ')
}

// Rejects when Notify refuses the email or can't be reached. The email address
// and personalisation are never logged: the personalisation can hold a magic
// link.
async function sendEmail(templateName, emailAddress, personalisation) {
  const templateId = notifyConfig.templates[templateName]

  if (!templateId) {
    throw new Error(`Unknown template '${templateName}'`)
  }

  const notify = getClient()

  try {
    const response = await notify.sendEmail(templateId, emailAddress, {
      personalisation
    })
    logger.info({ templateName }, 'Notify email sent')
    return response
  } catch (error) {
    const failure = describeFailure(templateName, error)
    logger.error(
      { ...failure, templateId },
      `Notify email failed: ${failureSummary(failure)}`
    )
    throw new NotifySendError(failure)
  }
}

export { sendEmail }
