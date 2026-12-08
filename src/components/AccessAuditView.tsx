import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { RefreshCw, ShieldAlert, UserPlus } from 'lucide-react';
import type { AuditLogEntry, AuthUser, UserRole } from '../types/brief';
import { apiFetch, parseJsonResponse } from '../utils/api';

interface AccessAuditViewProps {
  currentUser: AuthUser;
}

const ALL_ROLES: UserRole[] = ['ceo', 'admin'];

export function AccessAuditView({ currentUser }: AccessAuditViewProps) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const [actionFilter, setActionFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('admin');
  const [newPassword, setNewPassword] = useState('');
  const [isCreating, setIsCreating] = useState(false);

  const limit = 25;

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        limit: String(limit),
        offset: String(auditOffset),
      });
      if (actionFilter.trim()) params.set('action', actionFilter.trim());
      if (roleFilter) params.set('role', roleFilter);

      const [usersRes, auditRes] = await Promise.all([
        apiFetch('/api/users'),
        apiFetch(`/api/audit?${params.toString()}`),
      ]);

      const usersData = await parseJsonResponse<{ users?: AuthUser[]; error?: string }>(usersRes);
      if (!usersRes.ok) throw new Error(usersData.error || 'Failed to load users.');

      const auditData = await parseJsonResponse<{
        entries?: AuditLogEntry[];
        total?: number;
        error?: string;
      }>(auditRes);
      if (!auditRes.ok) throw new Error(auditData.error || 'Failed to load audit log.');

      setUsers(usersData.users ?? []);
      setAuditEntries(auditData.entries ?? []);
      setAuditTotal(auditData.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load access controls.');
    } finally {
      setIsLoading(false);
    }
  }, [auditOffset, actionFilter, roleFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);
    setIsCreating(true);
    try {
      const res = await apiFetch('/api/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          email: newEmail.trim(),
          role: newRole,
          password: newPassword,
        }),
      });
      const data = await parseJsonResponse<{ user?: AuthUser; error?: string }>(res);
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Failed to create user.');
      }
      setNewName('');
      setNewEmail('');
      setNewPassword('');
      setStatusMessage(`Created ${data.user.role.toUpperCase()} account for ${data.user.email}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateUser = async (
    targetUser: AuthUser,
    patch: { role?: UserRole; active?: boolean },
  ) => {
    setError(null);
    setStatusMessage(null);
    try {
      const res = await apiFetch(`/api/users/${encodeURIComponent(targetUser.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await parseJsonResponse<{ user?: AuthUser; error?: string }>(res);
      if (!res.ok || !data.user) {
        throw new Error(data.error || 'Failed to update user.');
      }
      setStatusMessage(`Updated account settings for ${data.user.email}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user.');
    }
  };

  const isDemo = Boolean(currentUser.isDemo);
  const assignableRolesForActor: UserRole[] = ALL_ROLES;

  return (
    <div className="flex flex-col gap-[20px]">
      <header className="flex flex-wrap items-center justify-between gap-[12px] border-b border-outline-variant pb-[16px]">
        <div className="flex items-center gap-[10px]">
          <ShieldAlert className="w-[20px] h-[20px] text-primary shrink-0" aria-hidden="true" />
          <div className="flex flex-col gap-[2px]">
            <h1 className="font-headline text-[24px] leading-[30px] tracking-[-0.25px] font-semibold text-on-surface">
              Access Control &amp; Audit Log
            </h1>
            <p className="text-[13px] leading-[18px] text-on-surface-variant">
              Manage CEO and Admin RBAC accounts and inspect server-recorded security events.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[12px] leading-[16px] font-semibold hover:bg-surface-bright"
        >
          <RefreshCw className={`w-[14px] h-[14px] ${isLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </header>

      {error ? (
        <div
          role="alert"
          className="bg-error-container text-on-error-container border border-error/30 rounded-[8px] p-[12px] text-[13px] leading-[18px]"
        >
          {error}
        </div>
      ) : null}

      {statusMessage ? (
        <div
          role="status"
          className="bg-success-container text-on-success-container border border-success/30 rounded-[8px] p-[12px] text-[13px] leading-[18px]"
        >
          {statusMessage}
        </div>
      ) : null}

      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[16px]">
        <div className="flex items-center justify-between gap-[8px] border-b border-outline-variant pb-[10px]">
          <h2 className="font-headline text-[18px] leading-[24px] font-semibold text-on-surface">
            {isDemo ? `Demo Accounts (${users.length})` : `Workspace Accounts (${users.length})`}
          </h2>
          <span className="font-mono text-[11px] text-outline">
            Authenticated Roles: CEO · Admin
          </span>
        </div>

        {isDemo ? (
          <div className="bg-secondary-container/60 text-on-secondary-container border border-secondary/40 rounded-[8px] p-[12px] text-[13px] leading-[18px]">
            DEMO ENVIRONMENT: Showing synthetic demo profiles only. Creating users, changing roles,
            and altering permanent account settings are locked in Demo Mode.
          </div>
        ) : (
          <form
            onSubmit={handleCreateUser}
            className="grid grid-cols-1 md:grid-cols-5 gap-[10px] bg-surface-container-low border border-outline-variant rounded-[8px] p-[12px] items-end"
          >
          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[11px] font-semibold text-on-surface-variant">
              Name
            </span>
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Elena Vance"
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[11px] font-semibold text-on-surface-variant">
              Email
            </span>
            <input
              type="email"
              required
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="elena@vektor.io"
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[11px] font-semibold text-on-surface-variant">
              Role
            </span>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            >
              {assignableRolesForActor.map((r) => (
                <option key={r} value={r}>
                  {r.toUpperCase()}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-[4px]">
            <span className="font-label text-[11px] font-semibold text-on-surface-variant">
              Password (min 8 chars)
            </span>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="••••••••"
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[7px] text-[13px] focus:border-primary focus:outline-none"
            />
          </label>

          <button
            type="submit"
            disabled={isCreating}
            className="inline-flex items-center justify-center gap-[6px] px-[12px] py-[8px] rounded-[6px] bg-primary text-on-primary font-label text-[12px] leading-[18px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-60"
          >
            <UserPlus className="w-[14px] h-[14px]" aria-hidden="true" />
            <span>{isCreating ? 'Adding...' : 'Add account'}</span>
          </button>
        </form>
        )}

        <div className="w-full overflow-x-auto bg-surface-container-low border border-outline-variant rounded-[8px]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-outline-variant bg-surface-container-lowest">
                <th className="px-[14px] py-[10px] font-label text-[11px] uppercase text-outline">
                  User
                </th>
                <th className="px-[14px] py-[10px] font-label text-[11px] uppercase text-outline">
                  Role
                </th>
                <th className="px-[14px] py-[10px] font-label text-[11px] uppercase text-outline">
                  Status
                </th>
                <th className="px-[14px] py-[10px] font-label text-[11px] uppercase text-outline text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant">
              {users.map((u) => {
                const isSelf = u.id === currentUser.id;
                const adminBlockedOnCeo = currentUser.role !== 'ceo' && u.role === 'ceo';
                return (
                  <tr key={u.id}>
                    <td className="px-[14px] py-[10px]">
                      <div className="flex flex-col">
                        <span className="text-[13px] font-semibold text-on-surface">
                          {u.name} {isSelf ? '(You)' : ''}
                        </span>
                        <span className="font-mono text-[11px] text-outline">{u.email}</span>
                      </div>
                    </td>
                    <td className="px-[14px] py-[10px]">
                      <select
                        aria-label={`Role for ${u.email}`}
                        disabled={isDemo || adminBlockedOnCeo}
                        value={u.role}
                        onChange={(e) =>
                          void handleUpdateUser(u, { role: e.target.value as UserRole })
                        }
                        className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[8px] py-[5px] text-[12px] disabled:opacity-50"
                      >
                        {ALL_ROLES.map((r) => (
                          <option
                            key={r}
                            value={r}
                            disabled={currentUser.role !== 'ceo' && r === 'ceo'}
                          >
                            {r.toUpperCase()}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-[14px] py-[10px]">
                      <span
                        className={`inline-flex px-[8px] py-[3px] rounded-[4px] font-label text-[11px] font-semibold ${
                          u.active
                            ? 'bg-success-container text-on-success-container'
                            : 'bg-error-container text-on-error-container'
                        }`}
                      >
                        {u.active ? 'Active' : 'Suspended'}
                      </span>
                    </td>
                    <td className="px-[14px] py-[10px] text-right">
                      <button
                        type="button"
                        disabled={isDemo || isSelf || adminBlockedOnCeo}
                        onClick={() => void handleUpdateUser(u, { active: !u.active })}
                        className="px-[10px] py-[5px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] font-semibold hover:bg-surface-bright disabled:opacity-40"
                      >
                        {u.active ? 'Suspend' : 'Reactivate'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-surface-container border border-outline-variant rounded-[8px] p-[16px] flex flex-col gap-[12px]">
        <div className="flex flex-wrap items-center justify-between gap-[10px] border-b border-outline-variant pb-[10px]">
          <h2 className="font-headline text-[18px] leading-[24px] font-semibold text-on-surface">
            Audit Trail ({auditTotal})
          </h2>

          <div className="flex flex-wrap items-center gap-[8px]">
            <input
              type="text"
              value={actionFilter}
              onChange={(e) => {
                setAuditOffset(0);
                setActionFilter(e.target.value);
              }}
              placeholder="Filter action (e.g. approval, auth)..."
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[6px] text-[12px] focus:border-primary focus:outline-none"
            />
            <select
              aria-label="Filter audit logs by role"
              value={roleFilter}
              onChange={(e) => {
                setAuditOffset(0);
                setRoleFilter(e.target.value);
              }}
              className="rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[10px] py-[6px] text-[12px] focus:border-primary focus:outline-none"
            >
              <option value="">All roles</option>
              {ALL_ROLES.map((r) => (
                <option key={r} value={r}>
                  {r.toUpperCase()}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="w-full overflow-x-auto bg-surface-container-low border border-outline-variant rounded-[8px]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-outline-variant bg-surface-container-lowest">
                <th className="px-[12px] py-[10px] font-label text-[11px] uppercase text-outline">
                  Time
                </th>
                <th className="px-[12px] py-[10px] font-label text-[11px] uppercase text-outline">
                  Actor
                </th>
                <th className="px-[12px] py-[10px] font-label text-[11px] uppercase text-outline">
                  Action
                </th>
                <th className="px-[12px] py-[10px] font-label text-[11px] uppercase text-outline">
                  Resource
                </th>
                <th className="px-[12px] py-[10px] font-label text-[11px] uppercase text-outline text-right">
                  Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant">
              {auditEntries.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-[14px] py-[16px] text-[13px] text-on-surface-variant">
                    No matching audit records found.
                  </td>
                </tr>
              ) : (
                auditEntries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-[12px] py-[9px] font-mono text-[11px] text-outline whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="px-[12px] py-[9px] text-[12px] text-on-surface">
                      <span>{entry.actorEmail ?? 'anonymous'}</span>
                      {entry.actorRole ? (
                        <span className="ml-[6px] font-mono text-[10px] uppercase text-outline">
                          [{entry.actorRole}]
                        </span>
                      ) : null}
                    </td>
                    <td className="px-[12px] py-[9px] font-mono text-[12px] text-primary">
                      {entry.action}
                    </td>
                    <td className="px-[12px] py-[9px] font-mono text-[11px] text-on-surface-variant">
                      {entry.resourceType}
                      {entry.resourceId ? `:${entry.resourceId.slice(0, 18)}` : ''}
                    </td>
                    <td className="px-[12px] py-[9px] text-right font-mono text-[11px]">
                      <span
                        className={`px-[6px] py-[2px] rounded-[4px] ${
                          entry.statusCode >= 400
                            ? 'bg-error-container text-on-error-container'
                            : 'bg-success-container text-on-success-container'
                        }`}
                      >
                        {entry.statusCode}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between gap-[8px]">
          <span className="font-mono text-[11px] text-outline tabular-nums">
            Showing {auditTotal === 0 ? 0 : auditOffset + 1}–
            {Math.min(auditOffset + limit, auditTotal)} of {auditTotal}
          </span>
          <div className="flex items-center gap-[6px]">
            <button
              type="button"
              disabled={auditOffset === 0}
              onClick={() => setAuditOffset((o) => Math.max(0, o - limit))}
              className="px-[10px] py-[5px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] font-semibold disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={auditOffset + limit >= auditTotal}
              onClick={() => setAuditOffset((o) => o + limit)}
              className="px-[10px] py-[5px] rounded-[6px] bg-surface-container-high text-on-surface border border-outline-variant font-label text-[11px] font-semibold disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
