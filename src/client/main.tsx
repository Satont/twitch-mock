import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Controls } from './Controls';
import { Events } from './Events';
import { Kick } from './Kick';
import { Rewards } from './Rewards';
import { Chat } from './Chat';
import { Users } from './Users';
import { Icon, request } from './shared';
import './styles.css';

type Page = 'overview' | 'events' | 'kick' | 'users' | 'rewards' | 'chat' | 'settings';

const pages: { id: Page; title: string; short: string; description: string; icon: string }[] = [
  {
    id: 'overview',
    title: 'Overview',
    short: 'Stream',
    description: 'Channel state returned by the mock API',
    icon: 'dashboard',
  },
  {
    id: 'events',
    title: 'EventSub',
    short: 'Events',
    description: 'Trigger events for connected WebSocket clients',
    icon: 'events',
  },
  {
    id: 'kick',
    title: 'Kick',
    short: 'Kick',
    description: 'Send signed Kick webhooks',
    icon: 'webhook',
  },
  {
    id: 'users',
    title: 'Users',
    short: 'Users',
    description: 'Users resolved by Helix and Kick public APIs',
    icon: 'users',
  },
  {
    id: 'rewards',
    title: 'Channel Points',
    short: 'Rewards',
    description: 'Rewards and viewer redemptions',
    icon: 'rewards',
  },
  {
    id: 'chat',
    title: 'Chat',
    short: 'Chat',
    description: 'Send messages and watch channel activity',
    icon: 'chat',
  },
  {
    id: 'settings',
    title: 'Settings',
    short: 'Settings',
    description: 'Account type and authorization failures',
    icon: 'settings',
  },
];

const hrefOf = (id: Page) =>
  id === 'chat' ? '/admin/chat' : id === 'overview' ? '/admin' : `/admin#${id}`;

function getPage(): Page {
  if (location.pathname === '/admin/chat') return 'chat';
  const id = location.hash.slice(1);

  return pages.some((page) => page.id === id) ? (id as Page) : 'overview';
}

function App() {
  const [page, setPage] = useState<Page>(getPage),
    [online, setOnline] = useState<boolean | null>(null);

  useEffect(() => {
    const handle = () => setPage(getPage());
    window.addEventListener('popstate', handle);
    window.addEventListener('hashchange', handle);

    return () => {
      window.removeEventListener('popstate', handle);
      window.removeEventListener('hashchange', handle);
    };
  }, []);
  useEffect(() => {
    request('/admin/state/stream')
      .then((value) => setOnline(Boolean(value.online)))
      .catch(() => setOnline(null));
  }, [page]);

  function navigate(next: Page) {
    history.pushState(null, '', hrefOf(next));
    setPage(next);
    window.scrollTo(0, 0);
  }

  const current = pages.find((item) => item.id === page)!;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a
          className="brand"
          href="/admin"
          onClick={(e) => {
            e.preventDefault();
            navigate('overview');
          }}
          aria-label="TwitchMock home"
        >
          <span className="brand-mark">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M4 3.5h16v11l-4.2 4.2h-3.2L10 21v-2.3H6V6.5L4 8V3.5Z" fill="currentColor" />
              <path d="M10 7v5M15 7v5" stroke="#101011" strokeWidth="2" />
            </svg>
          </span>
          <span>TwitchMock</span>
        </a>
        <nav className="navigation" aria-label="Main navigation">
          {pages.map((item) => (
            <a
              key={item.id}
              href={hrefOf(item.id)}
              className={page === item.id ? 'active' : ''}
              aria-label={item.title}
              title={item.title}
              aria-current={page === item.id ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(item.id);
              }}
            >
              <Icon name={item.icon} />
              <span className="nav-label">{item.title}</span>
              <span className="nav-short" aria-hidden="true">
                {item.short}
              </span>
            </a>
          ))}
        </nav>
        <span className={`status-pill sidebar-status ${online ? 'live' : ''}`}>
          <i />
          <span className="nav-label">
            {online === null ? 'Status unknown' : online ? 'Stream live' : 'Stream offline'}
          </span>
        </span>
      </aside>
      <main className="main-content">
        <header className="page-heading">
          <h1>{current.title}</h1>
          <p>{current.description}</p>
        </header>
        {(page === 'overview' || page === 'settings') && (
          <Controls key={page} tab={page} onStream={setOnline} />
        )}
        {page === 'events' && <Events />}
        {page === 'kick' && <Kick />}
        {page === 'users' && <Users />}
        {page === 'rewards' && <Rewards />}
        {page === 'chat' && <Chat />}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
