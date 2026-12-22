import { getAddressServiceToken } from './access-token.js'

export async function findAddresses() {
  await getAddressServiceToken()
  return []
}
