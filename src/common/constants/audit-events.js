// `event` values written to the CDP audit stream.
export const EMAIL_VERIFICATION_LINK_REQUESTED =
  'EMAIL_VERIFICATION_LINK_REQUESTED'
export const EMAIL_VERIFICATION_LINK_SENT = 'EMAIL_VERIFICATION_LINK_SENT'
export const EMAIL_VERIFICATION_LINK_SEND_FAILED =
  'EMAIL_VERIFICATION_LINK_SEND_FAILED'
export const EMAIL_VERIFICATION_RATE_LIMITED = 'EMAIL_VERIFICATION_RATE_LIMITED'
export const EMAIL_VERIFICATION_VERIFIED = 'EMAIL_VERIFICATION_VERIFIED'
export const EMAIL_VERIFICATION_REJECTED = 'EMAIL_VERIFICATION_REJECTED'
export const REGISTRATION_EMAIL_NOT_VERIFIED = 'REGISTRATION_EMAIL_NOT_VERIFIED'
// POST /email-verifications/verify with a reference: a denied entitlement
// check (no such registration, or not the applicant's). One event for both
// cases — the payload must never let a reader tell them apart, matching the
// identical 403 response (see entitlement.js and magic-link-api-design.md
// §6.6).
export const REGISTRATION_ACCESS_DENIED = 'REGISTRATION_ACCESS_DENIED'
// The link was put back to PENDING after a later failure (grant or token
// issue) so the applicant can retry with the same link.
export const EMAIL_VERIFICATION_RESTORED = 'EMAIL_VERIFICATION_RESTORED'
// The restore itself failed — the applicant's link is spent with no access
// granted; today only logged, now also audited/counted so it's visible.
export const EMAIL_VERIFICATION_RESTORE_FAILED =
  'EMAIL_VERIFICATION_RESTORE_FAILED'
