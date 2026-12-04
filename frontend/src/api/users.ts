import { apiDelete, apiGet } from './client'

export type UserStatus = 'ACTIVE' | 'SUSPENDED'

// Mirrors toAccountView in services/identity/src/controllers/user.controller.ts.
export type UserAccount = {
  id: string
  username: string
  email: string
  role: 'USER' | 'ADMIN'
  status: UserStatus
  confirmedViolations: number
  suspendedAt: string | null
  createdAt: string
}

// AM user/get: GET /api/users/{id} (admin).
export function getUser(id: string, signal?: AbortSignal): Promise<UserAccount> {
  return apiGet<UserAccount>(`/users/${encodeURIComponent(id)}`, signal)
}

// AM user/delete: DELETE /api/users/{id} -> 204. 404 the account does not exist, 403 an admin account,
// 409 the account is not suspended (anymore).
export function deleteUser(id: string): Promise<void> {
  return apiDelete(`/users/${encodeURIComponent(id)}`)
}
