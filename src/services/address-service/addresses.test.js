import { getAddressServiceToken } from './access-token.js'
import { findAddresses } from './addresses.js'

vi.mock('./access-token.js', () => ({
  getAddressServiceToken: vi.fn()
}))

describe('findAddresses', () => {
  test('gets an address service token and finds no addresses yet', async () => {
    getAddressServiceToken.mockResolvedValue('token')

    expect(await findAddresses({ postcode: 'AA1 1AA' })).toEqual([])
    expect(getAddressServiceToken).toHaveBeenCalledTimes(1)
  })

  test('fails when no token can be got', async () => {
    getAddressServiceToken.mockRejectedValue(new Error('no credentials'))

    await expect(findAddresses({ postcode: 'AA1 1AA' })).rejects.toThrow(
      'no credentials'
    )
  })
})
