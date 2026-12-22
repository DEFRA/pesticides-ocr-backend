import { describe, test, expect, vi, beforeEach } from 'vitest'
import {
  successfulSendEmailMock,
  notifyRejectionMock,
  networkErrorMock,
  emailArgs
} from './notify.fixtures.js'

const {
  mockSendEmail,
  mockSetClient,
  mockAxiosCreate,
  mockProxyAgent,
  mockLogger,
  configValues
} = vi.hoisted(() => ({
  mockSendEmail: vi.fn(),
  mockSetClient: vi.fn(),
  mockAxiosCreate: vi.fn(() => ({ isAxiosInstance: true })),
  mockProxyAgent: vi.fn(),
  mockLogger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
  configValues: {
    httpProxy: '',
    notify: {
      keyMode: 'test',
      apiKey: 'TEST-KEY',
      templates: { submissionConfirmation: 'test-template-id' }
    }
  }
}))

vi.mock('notifications-node-client', () => {
  return {
    NotifyClient: vi.fn(function () {
      return { sendEmail: mockSendEmail, setClient: mockSetClient }
    })
  }
})

vi.mock('axios', () => ({ default: { create: mockAxiosCreate } }))

vi.mock('https-proxy-agent', () => ({
  HttpsProxyAgent: vi.fn(function (url) {
    mockProxyAgent(url)
  })
}))

vi.mock('#/config.js', () => ({
  config: { get: (key) => configValues[key] }
}))

vi.mock('#/common/helpers/logging/logger.js', () => ({
  createLogger: () => mockLogger
}))

const [, EMAIL_ADDRESS, PERSONALISATION] = emailArgs()

// Everything the logger was given, as one string, to search for leaks.
const loggedText = () =>
  JSON.stringify(
    Object.values(mockLogger).flatMap((log) => log.mock.calls),
    (_key, value) => (value instanceof Error ? value.message : value)
  )

let sendEmail
let NotifySendError

beforeEach(async () => {
  vi.resetModules()
  mockSetClient.mockClear()
  mockAxiosCreate.mockClear()
  mockProxyAgent.mockClear()
  configValues.httpProxy = ''
  configValues.notify.apiKey = 'TEST-KEY'
  configValues.notify.templates.submissionConfirmation = 'test-template-id'
  ;({ sendEmail, NotifySendError } =
    await import('#/services/notify/notify.js'))
})

describe('success', () => {
  test('resolves with the Notify response', async () => {
    mockSendEmail.mockResolvedValue(successfulSendEmailMock)

    const response = await sendEmail(...emailArgs())

    expect(response.status).toBe(201)
    expect(mockSendEmail).toHaveBeenCalledWith(
      'test-template-id',
      EMAIL_ADDRESS,
      { personalisation: PERSONALISATION }
    )
  })

  test('logs the template name but not the address or personalisation', async () => {
    mockSendEmail.mockResolvedValue(successfulSendEmailMock)

    await sendEmail(...emailArgs())

    expect(mockLogger.info).toHaveBeenCalledWith(
      { templateName: 'submissionConfirmation' },
      'Notify email sent'
    )
    expect(loggedText()).not.toContain(EMAIL_ADDRESS)
    expect(loggedText()).not.toContain(PERSONALISATION.submissionId)
  })
})

describe('proxy', () => {
  test('tunnels through the configured proxy with axios proxying off', async () => {
    configValues.httpProxy = 'http://proxy.example:3128'
    mockSendEmail.mockResolvedValue(successfulSendEmailMock)

    await sendEmail(...emailArgs())

    expect(mockProxyAgent).toHaveBeenCalledWith('http://proxy.example:3128')
    expect(mockAxiosCreate).toHaveBeenCalledWith(
      expect.objectContaining({ proxy: false, httpsAgent: expect.anything() })
    )
    expect(mockSetClient).toHaveBeenCalledWith({ isAxiosInstance: true })
  })

  test('leaves the client alone when no proxy is configured', async () => {
    mockSendEmail.mockResolvedValue(successfulSendEmailMock)

    await sendEmail(...emailArgs())

    expect(mockSetClient).not.toHaveBeenCalled()
  })
})

describe('failure', () => {
  test('throws when no API key is configured', async () => {
    configValues.notify.apiKey = ''
    vi.resetModules()
    ;({ sendEmail } = await import('#/services/notify/notify.js'))

    await expect(sendEmail(...emailArgs())).rejects.toThrow(
      'No Notify API key configured'
    )
  })

  test('puts the failure reason in the log message, or none when there is no message', async () => {
    mockSendEmail.mockRejectedValueOnce(new Error('write EPROTO wrong version'))
    await expect(sendEmail(...emailArgs())).rejects.toThrow()
    expect(mockLogger.error).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.stringContaining('reason=write EPROTO wrong version')
    )

    mockSendEmail.mockRejectedValueOnce({})
    await expect(sendEmail(...emailArgs())).rejects.toThrow()
    expect(mockLogger.error).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.stringContaining('reason=none')
    )
  })

  test('rejects with the status and errors when Notify refuses the email (400)', async () => {
    mockSendEmail.mockRejectedValue(notifyRejectionMock())

    const result = sendEmail(...emailArgs())

    await expect(result).rejects.toBeInstanceOf(NotifySendError)
    await expect(result).rejects.toMatchObject({
      status: 400,
      code: 'ERR_BAD_REQUEST',
      errors: [
        {
          error: 'BadRequestError',
          message: 'Can’t send to this recipient using a team-only API key'
        }
      ]
    })
  })

  test('rejects without a status or errors when Notify is unreachable', async () => {
    mockSendEmail.mockRejectedValue(networkErrorMock())

    const result = sendEmail(...emailArgs())

    await expect(result).rejects.toBeInstanceOf(NotifySendError)
    await expect(result).rejects.toMatchObject({
      status: undefined,
      errors: []
    })
  })

  test.each([
    ['a 400 rejection', notifyRejectionMock],
    ['a network error', networkErrorMock]
  ])(
    'logs %s without the address or personalisation',
    async (_label, failure) => {
      mockSendEmail.mockRejectedValue(failure())

      await expect(sendEmail(...emailArgs())).rejects.toThrow()

      expect(mockLogger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          templateName: 'submissionConfirmation',
          templateId: 'test-template-id'
        }),
        expect.stringContaining(
          'Notify email failed: template=submissionConfirmation'
        )
      )
      expect(loggedText()).not.toContain(EMAIL_ADDRESS)
      expect(loggedText()).not.toContain(PERSONALISATION.submissionId)
    }
  )

  test('puts the status, code and Notify errors in the log message itself', async () => {
    mockSendEmail.mockRejectedValue(notifyRejectionMock())

    await expect(sendEmail(...emailArgs())).rejects.toThrow()

    const [, message] = mockLogger.error.mock.calls[0]
    expect(message).toContain('status=400')
    expect(message).toContain('code=ERR_BAD_REQUEST')
    expect(message).toContain('BadRequestError')
  })

  test('says none for the status and code when Notify is unreachable', async () => {
    mockSendEmail.mockRejectedValue(networkErrorMock())

    await expect(sendEmail(...emailArgs())).rejects.toThrow()

    const [, message] = mockLogger.error.mock.calls[0]
    expect(message).toContain('status=none')
  })

  test('logs the shape of the API key, never the key', async () => {
    mockSendEmail.mockResolvedValue(successfulSendEmailMock)

    await sendEmail(...emailArgs())

    expect(mockLogger.info).toHaveBeenCalledWith(
      {
        apiKeyLength: 'TEST-KEY'.length,
        apiKeyHasWhitespace: false,
        apiKeyLooksValid: false
      },
      'Notify client created'
    )
    expect(loggedText()).not.toContain('TEST-KEY')
  })

  test('does not carry the address or personalisation on the rejection', async () => {
    mockSendEmail.mockRejectedValue(notifyRejectionMock())

    const error = await sendEmail(...emailArgs()).catch((e) => e)

    const serialised = JSON.stringify({ ...error, message: error.message })
    expect(serialised).not.toContain(EMAIL_ADDRESS)
    expect(serialised).not.toContain(PERSONALISATION.submissionId)
    expect(error.cause).toBeUndefined()
  })

  test('Throw error for unknown template', async () => {
    const response = sendEmail(
      ...emailArgs({ templateName: 'unknownTemplate' })
    )

    await expect(response).rejects.toThrow("Unknown template 'unknownTemplate'")
  })

  test('Throw error when no API key is configured', async () => {
    configValues.notify.apiKey = null

    const response = sendEmail(...emailArgs())

    await expect(response).rejects.toThrow('No Notify API key configured')
  })

  test('Throw error when no template ID is configured', async () => {
    configValues.notify.templates.submissionConfirmation = null

    const response = sendEmail(...emailArgs())

    await expect(response).rejects.toThrow(
      "Unknown template 'submissionConfirmation'"
    )
  })
})
