export type Access = 'none' | 'view' | 'edit';

/** A worker as returned by the server (never includes the password hash). */
export interface Worker {
  id: number;
  name: string;
  email: string;
  estates: string[];
  permissions: Record<string, unknown>;
  status: 'active' | 'inactive';
  lastActive: string | null;
  /** true for an MJM Intranet user with mobile access (signs in from the Intranet) */
  intranet?: boolean;  /** Set in PORT → Worker list: 'male' | 'female' | '' and 'local' | 'foreign' | '' */
  gender?: string;
  workerType?: string;
  /** Set in PORT → Worker list */
  workerNo?: string;
  opisproId?: string;
}

/** Shape the legacy Stock module expects in localStorage. */
export interface WorkerSession {
  id: number;
  email: string;
  name: string;
  estates: string[];
  estate: string;
  role: 'estate_user';
  permissions: Record<string, unknown>;
  /** The company shown on the Mantap home page; Stock reads it and tags saved records with it */
  company_id?: string;
  company_name?: string;
  /** The person's companies, each with its own locations (Plantation Operation structure).
   *  The menu picks a company first; estates then holds only that company's locations. */
  companies?: { id: string; name: string; locations: string[] }[];
  preview?: boolean; // an Intranet / PORT person looking at the mobile app (not a worker account)
}
