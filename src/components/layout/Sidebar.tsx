import { useState } from 'react';
import { ArrowUpRight, Church, LogOut } from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { routeItems } from '../../routes/routeItems';
import { useAuth } from '../../features/auth/AuthContext';
import { getErrorMessage } from '../../lib/errors';
import { useToast } from '../ui/Toast';
import { FINANCE_RECORD_TYPES } from '../../types/finance';
import { financeRecordTypeLabel } from '../../lib/financeCalculations';

interface SidebarProps {
  mobileOpen: boolean;
  onNavigate: () => void;
}

export default function Sidebar({ mobileOpen, onNavigate }: SidebarProps) {
  const [logoUnavailable, setLogoUnavailable] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { signOut, role } = useAuth();
  const { showToast } = useToast();
  const visibleRoutes = routeItems.filter((item) =>
    (!item.adminOnly || role === 'admin')
    && (!item.editorOnly || role === 'admin' || role === 'user')
    && !(role === 'group_leader' && ['/staff', '/contributions', '/finance'].includes(item.path)),
  );

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
      onNavigate();
      showToast('Signed out successfully', 'success');
      navigate('/login', { replace: true });
    } catch (error) {
      console.error(error);
      showToast(getErrorMessage(error), 'error');
      navigate('/login', { replace: true });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <aside
      className={clsx(
        'fixed inset-y-0 left-0 z-50 flex h-screen w-[280px] flex-col bg-primary px-4 pb-5 pt-6 text-white shadow-xl transition-transform duration-300 lg:translate-x-0',
        mobileOpen ? 'translate-x-0' : '-translate-x-full',
      )}
      aria-label="Main navigation"
    >
      <div className="flex shrink-0 items-center gap-3 px-2 pb-8">
        {!logoUnavailable ? (
          <img
            src="/logo.jpg"
            alt="PCG Newlife Congregation shield"
            className="h-12 w-12 shrink-0 rounded-xl bg-white object-contain p-1"
            onError={() => setLogoUnavailable(true)}
          />
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
            <Church aria-hidden="true" size={25} />
          </div>
        )}
        <div className="min-w-0">
          <p className="text-sm font-bold leading-5 tracking-wide">PCG Newlife Congregation, Lapaz</p>
          <p className="mt-1 text-[11px] leading-4 text-white/70">Abeka District</p>
        </div>
      </div>

      <p className="shrink-0 px-3 pb-3 text-[10px] font-bold uppercase tracking-[0.2em] text-white/50">Workspace</p>
      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden pr-1 [scrollbar-color:rgba(255,255,255,0.35)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-white/30 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar]:w-1.5" aria-label="Workspace pages">
        {visibleRoutes.map(({ path, label, icon: Icon }) => (
          <div key={path}>
          <NavLink
            to={path}
            onClick={onNavigate}
            className={({ isActive }) => clsx(
              'group flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium transition-colors',
              isActive ? 'bg-white text-primary shadow-sm' : 'text-white/80 hover:bg-white/10 hover:text-white',
            )}
          >
            <Icon aria-hidden="true" size={19} strokeWidth={1.9} />
            <span className="flex-1">{label}</span>
            {label === 'Dashboard' && <ArrowUpRight aria-hidden="true" className="opacity-45" size={15} />}
          </NavLink>
          {path === '/finance' && location.pathname === '/finance' && <div className="ml-8 space-y-1">
            {FINANCE_RECORD_TYPES.map((type) => <NavLink key={type} to={`/finance?type=${type}`} onClick={onNavigate}
              className={clsx('block rounded-lg px-3 py-2 text-xs font-medium', new URLSearchParams(location.search).get('type') === type ? 'bg-white/20 text-white' : 'text-white/75 hover:bg-white/10 hover:text-white')}>
              {financeRecordTypeLabel(type)}
            </NavLink>)}
          </div>}
          </div>
        ))}
      </nav>

      <div className="mt-4 shrink-0 rounded-xl border border-white/15 bg-white/10 p-4">
        <p className="text-xs font-semibold">Welcome</p>
        <p className="mt-1 text-xs leading-5 text-white/70">Your congregation workspace is ready to set up.</p>
      </div>
      <div className="mt-4 shrink-0 border-t border-white/15 pt-3">
        <button
          type="button"
          onClick={() => void handleSignOut()}
          disabled={signingOut}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:cursor-wait disabled:opacity-60"
        >
          <LogOut aria-hidden="true" size={19} className={signingOut ? 'animate-pulse' : undefined} />
          {signingOut ? 'Signing out…' : 'Logout'}
        </button>
      </div>
    </aside>
  );
}
