import { createRegistrationAccessRepository } from '#/repositories/registration-access.js'

// Record-level check for external users: the token must name this reference
// and an active grant must still exist for it, so a stale or revoked grant
// can't be used for the lifetime of the token.
export async function ownsRegistration(request, reference) {
  const { credentials } = request.auth
  if (credentials.registrationReference !== reference) {
    return false
  }

  const repository = createRegistrationAccessRepository({ db: request.db })
  return repository.isPermitted(credentials.subject, reference)
}
