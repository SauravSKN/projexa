export type Role = 'student' | 'mentor' | 'admin';

export type AccountStatus = 'active' | 'disabled';

export const ROLES: readonly Role[] = ['student', 'mentor', 'admin'] as const;

export const roleLabels: Record<Role, string> = {
  student: 'Student',
  mentor: 'Mentor',
  admin: 'Admin',
};

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  status: AccountStatus;
  mustChangePassword: boolean;
  createdAt: string;
  enrollment: string | null;
  department: string | null;
  academicSessionId: string | null;
  academicSession: string | null;
  batch: string | null;
}

export interface NewAccountInput {
  fullName: string;
  email: string;
  role: 'student' | 'mentor';
  enrollment?: string;
  department?: string;
  academicSessionId?: string;
  batch?: string;
}

export interface ProvisionedAccount {
  user: Profile;
  temporaryPassword: string;
  temporaryUntil: string;
}

export interface UserPage {
  users: Profile[];
  total: number;
  page: number;
  pageSize: number;
}

export interface HealthResponse {
  status: 'ok';
  database: 'connected';
  roles: Role[];
  timestamp: string;
}

export type ApiEnvelope<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string; details?: unknown } };
