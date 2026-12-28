import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, matchPath, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { ChevronsUpDown, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, UserPlus } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api.ts';
import { useMenuFlip } from '../lib/hooks.ts';
import { navCount, navFor, NAV_GROUPS, type NavItem } from '../lib/nav.ts';
import type { Command } from '../lib/commands.ts';
import type { Me, OverviewCounts } from '../../shared/auth.ts';
import type { GuardianshipListItem } from '../../shared/betreuung/guardianships.ts';
import { BRAND } from '../../shared/brand.ts';
import { isLocked, useGuardianships } from '../pages/betreuung/shared/case.ts';
import { CommandPalette } from './CommandPalette.tsx';
import { FeedbackButton } from './FeedbackButton.tsx';
import { JobTray } from './JobTray.tsx';
import { StepUpPrompt } from './StepUp.tsx';
import { Sheet } from './Sheet.tsx';
import { FactorNotice } from './SecondFactor.tsx';
import { LangSwitch } from './LangSwitch.tsx';
import { LegalFooter } from './LegalFooter.tsx';
import { useText } from '../lang/index.ts';
import { webExtension } from '../extensions.ts';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
/** Remembered per device: whoever folds the rail away on a small laptop wants it folded on the next visit too. */
const RAIL_KEY = 'ov.rail-collapsed';
/** Storage can be blocked (strict privacy settings): then the choice simply lasts for this visit. */
function railStored(): boolean {
  try { return localStorage.getItem(RAIL_KEY) === '1'; } catch { return false; }
}
function storeRail(collapsed: boolean) {
  try {
    if (collapsed) localStorage.setItem(RAIL_KEY, '1');
    else localStorage.removeItem(RAIL_KEY);
  } catch { /* not remembered, still applied */ }
}

export function Shell({ me, demo, feedback }: { me: Me; demo: boolean; feedback: boolean }) {
  const navigate = useNavigate();
  const tx = useText();
  const location = useLocation();
  const qc = useQueryClient();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(railStored);
  const toggleRail = () => {
    storeRail(!collapsed);
    setCollapsed(!collapsed);
  };
  // Phone tab bar: whether the Mehr sheet is open.
  const [tabSheet, setTabSheet] = useState<'mehr' | null>(null);
  // The guardianship of the address; on pages outside of one (settings) the one last open, or the only one.
  const { data: cases } = useGuardianships(me);
  const inPath = matchPath('/b/:id/*', location.pathname)?.params.id;
  const [last, setLast] = useState(inPath);
  if (inPath && inPath !== last) setLast(inPath);
  const caseId = inPath ?? (cases?.some((c) => c.id === last) ? last : cases?.length === 1 ? cases[0]!.id : undefined);
  const { data: counts } = useQuery({ queryKey: ['overview-counts', caseId], queryFn: () => api<OverviewCounts>(`/overview/counts${caseId ? `?guardianshipId=${caseId}` : ''}`) });

  useEffect(() => {
    setTabSheet(null);
    // Counts follow the work: each page change asks again, so a finished task drops off the rail.
    void qc.invalidateQueries({ queryKey: ['overview-counts'] });
  }, [location.pathname, qc]);
  useMenuFlip();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST' });
    qc.setQueryData(['me'], null);
    navigate('/anmelden');
  }, [qc, navigate]);
  const locked = isLocked(me);
  const items = useMemo(() => navFor(me.permissions, { caseId, locked }), [me.permissions, caseId, locked]);
  const count = (n: NavItem) => navCount(n, counts);
  const inGroup = (g: NavItem['group']) => items.filter((n) => n.group === g);
  const under = (n: NavItem) => (isRoot(n) ? location.pathname === n.path : location.pathname === n.path || location.pathname.startsWith(`${n.path}/`));
  // Tabs come from the nav's `tab` flag; "Mehr" holds every other entry, so each rail route stays reachable on a phone.
  const tabs = items.filter((n) => n.tab);
  const more = items.filter((n) => !tabs.includes(n));
  const inMore = !tabs.some(under);
  const commands = useMemo<Command[]>(
    () => [
      ...items.map((n) => ({ id: `nav-${n.path}`, label: tx(n.label), hint: tx('shell.goTo'), icon: n.icon, keywords: n.keywords, run: () => navigate(n.path) })),
      ...(!locked && me.permissions.guardianships === 'write' ? [{ id: 'new-case', label: tx('shell.newCase'), icon: UserPlus, keywords: 'new add neu hinzufügen', run: () => navigate('/betreuungen/neu') }] : []),
      { id: 'logout', label: tx('shell.signOut'), icon: LogOut, keywords: 'logout sign out abmelden ausloggen', run: () => void logout() },
    ],
    [items, navigate, logout, tx, locked, me.permissions.guardianships],
  );

  return (
    <div className="shell" data-rail={collapsed ? 'collapsed' : undefined}>
      <a href="#main" className="sr-only skip-link">{tx('shell.skipToContent')}</a>
      <aside className="rail">
        <div className="rail-top">
          <Link className="wordmark" to="/"><Mark />{BRAND.name}</Link>
          <button className="rail-toggle" aria-expanded={!collapsed} aria-controls="rail-nav" title={collapsed ? tx('shell.rail.expand') : tx('shell.rail.collapse')} onClick={toggleRail}>
            {collapsed ? <PanelLeftOpen size={18} aria-hidden /> : <PanelLeftClose size={18} aria-hidden />}
            <span className="sr-only">{tx('shell.rail.menu')}</span>
          </button>
        </div>
        <CaseSwitch caseId={caseId} cases={cases} />
        <button className="rail-search" title={collapsed ? tx('shell.search') : undefined} onClick={() => setPaletteOpen(true)}>
          <Search size={16} aria-hidden /> <span className="rail-label">{tx('shell.search')}</span>
          <kbd className="rail-label">{isMac ? '⌘' : tx('shell.ctrlKey')} K</kbd>
        </button>
        <nav id="rail-nav" aria-label={tx('shell.mainNav')}>
          {inGroup('top').map((n) => <RailLink key={n.path} n={n} count={count(n)} collapsed={collapsed} />)}
          {(['main'] as const).map((g) => inGroup(g).length > 0 && (
            <div key={g} role="group" aria-labelledby={`rail-${g}`}>
              <div className="rail-group" id={`rail-${g}`}><span className="rail-label">{tx(NAV_GROUPS[g])}</span></div>
              {inGroup(g).map((n) => <RailLink key={n.path} n={n} count={count(n)} collapsed={collapsed} />)}
            </div>
          ))}
        </nav>
        <div className="rail-foot">
          {inGroup('foot').map((n) => <NavLink key={n.path} to={n.path} title={collapsed ? tx(n.label) : undefined}><n.icon size={16} aria-hidden /> <span className="rail-label">{tx(n.label)}</span></NavLink>)}
          <LangSwitch className="lang-switch" collapsed={collapsed} />
          <button title={collapsed ? tx('shell.signOut') : undefined} onClick={() => void logout()}><LogOut size={16} aria-hidden className="rail-icon-collapsed" /><span className="rail-label">{tx('shell.signOut')}</span></button>
          <div className="rail-org">{tx('shell.signedInAs', { name: me.name })}<small>{me.organization.name}</small></div>
          {!collapsed && <LegalFooter className="rail-legal" />}
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          {caseId ? <CaseSwitch caseId={caseId} cases={cases} /> : <Link className="wordmark" to="/"><Mark />{BRAND.name}</Link>}
          <button className="icon-btn" aria-label={tx('shell.search')} onClick={() => setPaletteOpen(true)}><Search size={20} /></button>
        </header>
        {locked && (
          <div className="mfa-banner" role="note">
            <span>{tx('shell.mfaBanner')}</span>
            <NavLink to="/einstellungen/sicherheit">{tx('shell.mfaBanner.link')}</NavLink>
          </div>
        )}
        {me.mfa.remind && !locked && /^\/betreuungen(\/neu)?$/.test(location.pathname) && <FactorNotice />}
        {demo && (
          <div className="demo-banner" role="note">
            <strong>Demo</strong> {tx('shell.demoBanner')}
          </div>
        )}
        {webExtension.banners.map((Banner, i) => <Banner key={i} me={me} />)}
        <main id="main" tabIndex={-1}>
          <Outlet />
        </main>
        <footer className="advice">{tx('bt.advice')}</footer>
      </div>
      <nav className="tabbar" aria-label={tx('shell.tabNav')}>
        {tabs.map((n) => (
          <Link key={n.path} to={n.path} aria-current={under(n) ? 'page' : undefined}>
            <n.icon size={20} aria-hidden />{tx(n.label)}
            {count(n) > 0 && <span className="tab-count">{count(n)}<span className="sr-only"> {tx('shell.open')}</span></span>}
          </Link>
        ))}
        {more.length > 0 && <button aria-haspopup="dialog" aria-expanded={tabSheet === 'mehr'} aria-current={inMore ? 'page' : undefined} onClick={() => setTabSheet('mehr')}><Menu size={20} aria-hidden />{tx('shell.more')}</button>}
      </nav>
      <Sheet title={tx('shell.more')} open={tabSheet !== null} onClose={() => setTabSheet(null)}>
        <ul className="tab-sheet-list">
          {more.map((n) => (
            <li key={n.path}>
              <Link to={n.path} aria-current={under(n) ? 'page' : undefined}>
                <n.icon size={18} aria-hidden />{tx(n.label)}
                {count(n) > 0 && <span className="rail-count">{count(n)}<span className="sr-only"> {tx('shell.open')}</span></span>}
              </Link>
            </li>
          ))}
          <li><LangSwitch iconSize={18} /></li>
          <li><button onClick={() => void logout()}><LogOut size={18} aria-hidden />{tx('shell.signOut')}</button></li>
        </ul>
        <LegalFooter className="sheet-legal" />
      </Sheet>
      {feedback && <FeedbackButton demo={demo} />}
      <JobTray />
      <StepUpPrompt />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} go={navigate} />
    </div>
  );
}

function RailLink({ n, count, collapsed }: { n: NavItem; count: number; collapsed: boolean }) {
  const tx = useText();
  return (
    <NavLink to={n.path} end={isRoot(n)} className="rail-link" title={collapsed ? tx(n.label) : undefined}>
      <n.icon size={18} aria-hidden />
      <span className="rail-label">{tx(n.label)}</span>
      {count > 0 && <span className="rail-count">{count}<span className="sr-only"> {tx('shell.open')}</span></span>}
    </NavLink>
  );
}

/** Entries whose path is the beginning of others: the start page and the overview of a guardianship. */
const isRoot = (n: NavItem) => n.path === '/' || /^\/b\/[^/]+$/.test(n.path);

/** The brand mark (public/logo.svg) in the ink of the rail. */
const Mark = () => <svg className="mark" viewBox="0 0 32 32" aria-hidden="true"><path fillRule="evenodd" d="M16 1.5c6 0 10.5 4 10.5 9.500S22 20.500 16 20.500 5.500 16.500 5.500 11 10 1.500 16 1.500Zm0 2c-3.200 0-5.200 3-5.200 7.500s2 7.500 5.200 7.500 5.200-3 5.200-7.500-2-7.500-5.200-7.500Z" /><path d="M3 23.500h26V26H3zM3 28.500h26V31H3z" /></svg>;

/** Whose papers these are: the person's name and file number, always in view, and the way to the other guardianships. */
function CaseSwitch({ caseId, cases }: { caseId?: string; cases?: GuardianshipListItem[] }) {
  const tx = useText();
  const { pathname } = useLocation();
  const c = cases?.find((x) => x.id === caseId);
  if (!c) return null;
  return (
    // The key closes the menu when the page changes.
    <details className="menu case-switch" key={pathname}>
      <summary title={c.personName}>
        <span className="case-initials" aria-hidden="true">{c.personName.split(' ').map((w) => w[0]).slice(0, 2).join('')}</span>
        <span className="case-name"><b>{c.personName}</b>{c.fileNumber && <span>{c.fileNumber}</span>}</span>
        <ChevronsUpDown size={18} aria-hidden /><span className="sr-only">{tx('shell.case.switch')}</span>
      </summary>
      <div className="menu-list">
        {cases!.filter((x) => x.id !== c.id).map((x) => <Link key={x.id} to={`/b/${x.id}`}>{x.personName}{x.fileNumber && <small>{x.fileNumber}</small>}</Link>)}
        <Link to="/betreuungen">{tx('shell.case.all')}</Link>
      </div>
    </details>
  );
}
