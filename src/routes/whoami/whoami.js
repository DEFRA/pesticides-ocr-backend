import { allowedActions, requireStaff } from '#/auth/access-policy.js'

export const whoami = {
  method: 'GET',
  path: '/whoami',
  options: {
    auth: requireStaff()
  },
  handler: (request, h) => {
    const { credentials } = request.auth
    const { subject, name, roles } = credentials
    return h.response({
      subject,
      name,
      roles,
      actions: allowedActions(credentials)
    })
  }
}
