import { useState, type FormEvent } from 'react';
import { Lock, Shield, ShieldCheck, Sparkles } from 'lucide-react';
import type { AuthUser, UserRole } from '../types/brief';
import { parseJsonResponse } from '../utils/api';

interface AuthGateProps {
  needsBootstrap: boolean;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

interface DemoProfileCard {
  role: UserRole;
  title: string;
  subtitle: string;
  person: string;
  permissions: string;
}

const DEMO_PROFILE_CARDS: DemoProfileCard[] = [
  {
    role: 'ceo',
    title: 'CEO',
    subtitle: 'Strategic Control',
    person: 'Alex Mercer',
    permissions: 'Approvals, AI Executive Brief, restricted vault, user access & full audit trail',
  },
  {
    role: 'admin',
    title: 'Admin',
    subtitle: 'Operational Control',
    person: 'Hana Takahashi',
    permissions: 'Team roster, task assignment, workload balance, CSV workflows & internal ops docs',
  },
];

export function AuthGate({ needsBootstrap, onAuthenticated }: AuthGateProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [demoLoadingRole, setDemoLoadingRole] = useState<UserRole | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const endpoint = needsBootstrap ? '/api/auth/bootstrap' : '/api/auth/login';
      const payload = needsBootstrap
        ? { name: name.trim(), email: email.trim(), password }
        : { email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await parseJsonResponse<{
        token?: string;
        user?: AuthUser;
        error?: string;
      }>(res);

      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || 'Authentication failed.');
      }

      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDemoLogin = async (profile: UserRole) => {
    setError(null);
    setDemoLoadingRole(profile);

    try {
      const res = await fetch('/api/auth/demo-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile }),
      });

      const data = await parseJsonResponse<{
        token?: string;
        user?: AuthUser;
        error?: string;
      }>(res);

      if (!res.ok || !data.token || !data.user) {
        throw new Error(data.error || 'Unable to start demo session.');
      }

      onAuthenticated(data.token, data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setDemoLoadingRole(null);
    }
  };

  const renderRoleIcon = (role: UserRole) => {
    if (role === 'ceo') return <ShieldCheck className="w-[15px] h-[15px] text-primary shrink-0" aria-hidden="true" />;
    return <Shield className="w-[15px] h-[15px] text-secondary shrink-0" aria-hidden="true" />;
  };

  return (
    <div className="min-h-screen w-full bg-surface text-on-surface flex items-center justify-center p-[24px] font-body">
      <div className="w-full max-w-[920px] grid grid-cols-1 lg:grid-cols-12 gap-[20px] items-stretch">
        <section className="lg:col-span-6 bg-surface-container border border-outline-variant rounded-[8px] p-[24px] flex flex-col gap-[20px]">
          <div className="flex items-start gap-[12px] border-b border-outline-variant pb-[16px]">
            <div className="w-[38px] h-[38px] rounded-[8px] bg-surface-container-high border border-outline-variant flex items-center justify-center shrink-0">
              {needsBootstrap ? (
                <Shield className="w-[18px] h-[18px] text-primary" aria-hidden="true" />
              ) : (
                <Lock className="w-[18px] h-[18px] text-primary" aria-hidden="true" />
              )}
            </div>
            <div className="flex flex-col gap-[4px]">
              <h1 className="font-headline text-[20px] leading-[26px] font-semibold text-on-surface">
                {needsBootstrap ? 'Initialize CEO Account' : 'CEO Command Centre'}
              </h1>
              <p className="text-[13px] leading-[18px] text-on-surface-variant">
                {needsBootstrap
                  ? 'First-time setup: create the primary CEO executive account to unlock workspace access and role management.'
                  : 'Sign in with your workspace credentials. Permissions and document access are enforced by role.'}
              </p>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-[14px]">
            {needsBootstrap ? (
              <label className="flex flex-col gap-[6px]">
                <span className="font-label text-[12px] leading-[16px] font-semibold text-on-surface-variant">
                  Full Name
                </span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Mercer"
                  autoComplete="name"
                  className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[12px] py-[8px] text-[14px] leading-[20px] focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
                />
              </label>
            ) : null}

            <label className="flex flex-col gap-[6px]">
              <span className="font-label text-[12px] leading-[16px] font-semibold text-on-surface-variant">
                Work Email
              </span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ceo@company.com"
                autoComplete="email"
                className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[12px] py-[8px] text-[14px] leading-[20px] focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-[6px]">
              <span className="font-label text-[12px] leading-[16px] font-semibold text-on-surface-variant">
                Password {needsBootstrap ? '(min 8 characters)' : ''}
              </span>
              <input
                type="password"
                required
                minLength={needsBootstrap ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete={needsBootstrap ? 'new-password' : 'current-password'}
                className="w-full rounded-[6px] bg-surface-container-lowest text-on-surface border border-outline-variant px-[12px] py-[8px] text-[14px] leading-[20px] focus:border-primary focus:ring-1 focus:ring-primary focus:outline-none"
              />
            </label>

            {error ? (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-[6px] p-[10px] text-[13px] leading-[18px]"
              >
                {error}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={isSubmitting || demoLoadingRole !== null}
              className="w-full mt-[4px] inline-flex items-center justify-center px-[16px] py-[10px] rounded-[6px] bg-primary text-on-primary font-label text-[13px] leading-[18px] font-semibold hover:bg-primary-container hover:text-on-primary-container disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100"
            >
              {isSubmitting
                ? needsBootstrap
                  ? 'Creating CEO account...'
                  : 'Signing in...'
                : needsBootstrap
                ? 'Create CEO Account & Enter'
                : 'Sign In'}
            </button>
          </form>
        </section>

        <section
          aria-labelledby="demo-workspace-heading"
          className="lg:col-span-6 bg-surface-container border border-outline-variant rounded-[8px] p-[24px] flex flex-col justify-between gap-[16px]"
        >
          <div className="flex flex-col gap-[16px]">
            <div className="flex items-start justify-between gap-[12px] border-b border-outline-variant pb-[16px]">
              <div className="flex items-start gap-[10px]">
                <div className="w-[38px] h-[38px] rounded-[8px] bg-secondary-container border border-outline-variant flex items-center justify-center shrink-0">
                  <Sparkles className="w-[18px] h-[18px] text-secondary" aria-hidden="true" />
                </div>
                <div className="flex flex-col gap-[4px]">
                  <h2
                    id="demo-workspace-heading"
                    className="font-headline text-[18px] leading-[24px] font-semibold text-on-surface"
                  >
                    Explore Demo Workspace
                  </h2>
                  <p className="text-[13px] leading-[18px] text-on-surface-variant">
                    Launch an isolated, server-authenticated session on synthetic Vektor Systems data
                    as CEO (Strategic Control) or Admin (Operational Control).
                  </p>
                </div>
              </div>
              <span className="inline-flex px-[8px] py-[3px] rounded-[4px] bg-secondary-container text-on-secondary-container font-label text-[10px] leading-[14px] tracking-[0.4px] font-semibold uppercase shrink-0">
                DEMO
              </span>
            </div>

            <div className="grid grid-cols-1 gap-[12px]">
              {DEMO_PROFILE_CARDS.map((card) => {
                const isLoadingThis = demoLoadingRole === card.role;
                return (
                  <button
                    key={card.role}
                    type="button"
                    disabled={isSubmitting || demoLoadingRole !== null}
                    onClick={() => void handleDemoLogin(card.role)}
                    className="text-left bg-surface-container-low border border-outline-variant rounded-[8px] p-[14px] flex flex-col gap-[6px] hover:bg-surface-container-high hover:border-primary/60 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-primary transition-colors duration-100"
                  >
                    <div className="flex items-center justify-between gap-[8px] w-full">
                      <span className="inline-flex items-center gap-[8px] font-headline text-[15px] leading-[20px] font-semibold text-on-surface">
                        {renderRoleIcon(card.role)}
                        <span>{card.title}</span>
                        <span className="font-mono text-[10px] leading-[14px] px-[6px] py-[2px] rounded-[4px] bg-surface-container-high text-on-surface-variant border border-outline-variant uppercase">
                          {card.subtitle}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] leading-[16px] text-primary shrink-0">
                        {isLoadingThis ? 'Starting...' : 'Enter →'}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] leading-[16px] text-on-surface-variant">
                      {card.person}
                    </span>
                    <span className="text-[12px] leading-[17px] text-outline">
                      {card.permissions}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="text-[12px] leading-[17px] text-outline border-t border-outline-variant pt-[12px]">
            Demo sessions enforce full server-side RBAC, use synthetic sample data only, and cannot
            access real company records or alter permanent accounts.
          </p>
        </section>
      </div>
    </div>
  );
}
