import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Header from './header/header';
import Sidebar from './sidebar/sidebar';
import AcceptCookie from '../components/acceptCookie';
import SignInDialog from '../components/signInDialog';
import AiChatWidget from '../components/aiChat/AiChatWidget';
import { LAB_ASSISTANT_ENABLED } from '../components/aiChat/enabled';
import TopProgressBar from '../components/topProgressBar';
import ScrollMemory from '../components/scrollMemory';
import useCommonStore from '../stores/common';
import { useDrawerMode } from '../hooks/useDrawerMode';
import { useNavTrailRecorder } from '../hooks/useNavTrail';
import { EMBEDDED } from '../utils/embedded';

const Layout = () => {
  const location = useLocation();
  // Remembers the pages each experiment or AI Project was opened through, for their breadcrumbs.
  useNavTrailRecorder();
  const mobileDrawerOpen = useCommonStore((state) => state.mobileDrawerOpen);
  const setMobileDrawerOpen = useCommonStore((state) => state.setMobileDrawerOpen);
  // The desktop analyzer and an AI Project draw the header in their own left column (<Header inPage />); meanwhile the app
  // skips the full-width one and the body takes the whole window height.
  const headerInPage = useCommonStore((state) => state.headerInPage);
  // Drawer mode = the sidebar is an overlay drawer: mobile (any page) OR a desktop page that hides the nav
  // (the Experiment Analyzer, an AI Project — see useDrawerMode).
  const drawerMode = useDrawerMode();

  // Always close the drawer on navigation (covers links that bypass the sidebar's own handler, and
  // leaving a page that hides the nav).
  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [location.pathname, setMobileDrawerOpen]);

  // Force the drawer closed whenever we're NOT in drawer mode, so a resize (or navigating from the
  // analyzer to a normal desktop page) never leaves the off-canvas drawer stuck open. Keeps the drawer
  // usable on the desktop analyzer.
  useEffect(() => {
    if (!drawerMode) setMobileDrawerOpen(false);
  }, [drawerMode, setMobileDrawerOpen]);

  // Whether the drawer shows, as of this render: navigating from the desktop analyzer's drawer leaves the
  // close to the effects above (see Sidebar's go()), so the first frame of a page without a drawer must
  // not paint the dimmed backdrop still flagged open.
  const drawerOpen = drawerMode && mobileDrawerOpen;
  const appClassName = [
    'app',
    headerInPage && 'app-header-in-page',
    drawerOpen && 'app-drawer-open',
    EMBEDDED && 'app-embedded',
  ]
    .filter(Boolean)
    .join(' ');

  // An embedded window (utils/embedded.ts) is the page alone: no header, no navigation, no storage
  // notice (the article around the frame has its own) and no assistant.
  if (EMBEDDED) {
    return (
      <div className={appClassName}>
        <TopProgressBar />
        <div className="body">
          <div className="content">
            <Outlet />
          </div>
        </div>
        <SignInDialog />
      </div>
    );
  }

  return (
    <div className={appClassName}>
      {/* Remembers each history entry's scroll offset in `.content` and restores it on Back/Forward. */}
      <ScrollMemory />
      <TopProgressBar />
      {!headerInPage && <Header />}
      <div className="body">
        <Sidebar />
        {/* Dim backdrop behind the mobile drawer; tapping it closes the drawer. Hidden on desktop. */}
        <div className={`sidebar-backdrop ${drawerOpen ? 'visible' : ''}`} onClick={() => setMobileDrawerOpen(false)} />
        <div className="content">
          <Outlet />
        </div>
      </div>
      <AcceptCookie />
      {/* The one provider chooser every "Sign in" affordance opens (services/auth signIn()). */}
      <SignInDialog />
      {/* Site-wide AI assistant; renders its own bottom-right FAB and self-gates to staff. Hidden for now
          (components/aiChat/enabled.ts). */}
      {LAB_ASSISTANT_ENABLED && <AiChatWidget />}
    </div>
  );
};

export default Layout;
