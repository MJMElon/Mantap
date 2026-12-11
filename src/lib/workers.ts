import { portCompany } from './auth';
import { adminSupabase, callFunction } from './supabase';
import type { Worker } from './types';

// All worker changes go through the mantap-worker-admin Edge Function,
// which checks that the caller is the Super Admin.
// Opened from PORT for one company: every call is limited to that company.
const call = <T>(body: Record<string, unknown>) => {
  const co = portCompany();
  return callFunction<T>(adminSupabase, 'mantap-worker-admin', co ? { ...body, company_id: co.id } : body);
};

export const listWorkers = () => call<{ workers: Worker[]; estates: string[] }>({ action: 'list' });

/** Workers sign in with their OPIS+ username + password, so no Mantap password is set. */
export const createWorker = (w: { userId: string; name: string; estates: string[]; access: Record<string, string> }) =>
  call<{ ok: true }>({ action: 'create', ...w });

export const updateWorker = (id: number, w: { name: string; estates: string[]; access: Record<string, string> }) =>
  call<{ ok: true }>({ action: 'update', id, ...w });

export const resetWorkerPassword = (id: number, password: string) =>
  call<{ ok: true }>({ action: 'reset_password', id, password });

export const setWorkerStatus = (id: number, status: 'active' | 'inactive') =>
  call<{ ok: true }>({ action: 'set_status', id, status });

export const deleteWorker = (id: number) => call<{ ok: true }>({ action: 'delete', id });

// ── User Access (who may use the Worker Portal) ───────────────────────
export interface PortalUser {
  email: string;
  name: string;
  web_access: boolean;
  mobile_access: boolean;
  estates: string[];
  permissions: Record<string, unknown>;
  /** false: has Plantation Operation access in the company but is not in Mantap yet (Edit adds them) */
  added?: boolean;
  /** has a Plantation Operation account: on the phone uses its companies and locations (no worker login) */
  port_account?: boolean;
}

export const listPortalUsers = () => call<{ users: PortalUser[]; estates: string[] }>({ action: 'portal_list' });

export const savePortalUser = (u: { email: string; name: string; web: boolean; mobile: boolean; estates: string[]; access: Record<string, string> }) =>
  call<{ ok: true; portAccount?: boolean }>({ action: 'portal_save', ...u });

export const removePortalUser = (email: string) => call<{ ok: true }>({ action: 'portal_remove', email });
