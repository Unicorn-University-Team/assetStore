import { apiDelete, apiGet } from './client'

export type AccountStatus = 'ACTIVE' | 'SUSPENDED'
export type UserStatusFilter = 'active' | 'suspended'

// AM user/list and user/get. status is the stored enum (ACTIVE, SUSPENDED).
export type UserAccount = {
  id: string
  username: string
  email: string
  role: 'USER' | 'ADMIN'
  status: AccountStatus
  confirmedViolations: number
  suspendedAt: string | null
  createdAt: string
}

type UserListResponse = {
  itemList: UserAccount[]
  pageInfo: { pageIndex: number; pageSize: number; total: number }
}

export type UserPage = { items: UserAccount[]; page: number; pageSize: number; total: number }

export async function listUsers(status: UserStatusFilter, page = 1, signal?: AbortSignal): Promise<UserPage> {
  const pageSize = 20
  const query = new URLSearchParams({ status, pageIndex: String(Math.max(0, page - 1)), pageSize: String(pageSize) })
  const response = await apiGet<UserListResponse>(`/users?${query}`, signal)
  return {
    items: response.itemList,
    page: response.pageInfo.pageIndex + 1,
    pageSize: response.pageInfo.pageSize,
    total: response.pageInfo.total,
  }
}

export function getUser(id: string, signal?: AbortSignal): Promise<UserAccount> {
  return apiGet<UserAccount>(`/users/${encodeURIComponent(id)}`, signal)
}

// US-8: DELETE /api/users/:id. 204 deleted, 404 gone, 403 admin, 409 not suspended, 502/503 content delete failed
// (the account stays and can be tried again).
export function deleteUser(id: string): Promise<void> {
  return apiDelete(`/users/${encodeURIComponent(id)}`)
}
