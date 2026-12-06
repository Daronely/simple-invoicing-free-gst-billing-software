import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
});

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({ isAdmin: true, canManagePlatform: false, userEmail: 'a@b.co', logout: vi.fn() }),
}));
vi.mock('./SidebarFYSwitcher', () => ({ default: () => null }));

import Sidebar from './Sidebar';

function render(hasCompany: boolean) {
  const client = new QueryClient();
  client.setQueryData(['company-setup-required'], hasCompany ? { name: 'Acme' } : { name: '' });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/settings/company?setup=required']}>
        <Sidebar />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Sidebar during company setup', () => {
  it('locks every page and keeps only company setup and logout usable', () => {
    const html = render(false);
    expect(html).toContain('Save your company details to open the rest of the app.');
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toContain('href="/invoices"');
    expect(html).toContain('href="/settings/company?setup=required"');
    expect(html).toContain('Logout');
  });

  it('is the normal sidebar once a company exists', () => {
    const html = render(true);
    expect(html).not.toContain('Save your company details');
    expect(html).not.toContain('aria-disabled');
    expect(html).toContain('href="/settings"');
  });
});

describe('Sidebar section header clicks (issue 1472)', () => {
  type ReactNodeLike = { props?: Record<string, unknown> };

  function collectElements(node: unknown, out: ReactNodeLike[] = []): ReactNodeLike[] {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const item of node) collectElements(item, out);
      return out;
    }
    const el = node as ReactNodeLike;
    out.push(el);
    if (el.props?.children) collectElements(el.props.children, out);
    return out;
  }

  async function renderSidebarTree(pathname: string, openSection: string | null = null) {
    vi.resetModules();
    const navigate = vi.fn();
    const onClose = vi.fn();
    const toggleSection = vi.fn();

    vi.doMock('react', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react')>();
      return {
        ...actual,
        useEffect: vi.fn(),
        useRef: <T,>(initial: T) => ({ current: initial }),
      };
    });
    vi.doMock('@tanstack/react-query', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@tanstack/react-query')>();
      return {
        ...actual,
        useQuery: () => ({ data: { name: 'Acme', enable_tcs: false }, error: null, isLoading: false }),
      };
    });
    vi.doMock('react-router-dom', async (importOriginal) => {
      const actual = await importOriginal<typeof import('react-router-dom')>();
      return {
        ...actual,
        useLocation: () => ({ pathname }),
        useNavigate: () => navigate,
      };
    });
    vi.doMock('../store/useSidebarStore', () => ({
      useSidebarStore: () => ({
        collapsed: false,
        toggleCollapsed: vi.fn(),
        openSection,
        toggleSection,
        openSectionFor: vi.fn(),
      }),
    }));

    const { default: FreshSidebar } = await import('./Sidebar');
    const tree = FreshSidebar({ isOpen: true, onClose });
    const elements = collectElements(tree);
    return { elements, navigate, onClose, toggleSection };
  }

  it.each([
    { id: 'reports', expectedPath: '/analytics' },
    { id: 'catalogue', expectedPath: '/catalogue' },
    { id: 'marketplace', expectedPath: '/marketplace' },
  ])('navigates without closing the mobile drawer when tapping $id from Overview', async ({ id, expectedPath }) => {
    const { elements, navigate, onClose } = await renderSidebarTree('/');
    const button = elements.find((el) => el.props?.['aria-controls'] === `nav-section-${id}`);
    expect(button).toBeDefined();
    (button!.props!.onClick as () => void)();
    expect(navigate).toHaveBeenCalledWith(expectedPath);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('navigates and closes the mobile drawer when tapping Sales from Overview', async () => {
    const { elements, navigate, onClose } = await renderSidebarTree('/');
    const button = elements.find((el) => el.props?.['aria-controls'] === 'nav-section-sales');
    expect(button).toBeDefined();
    (button!.props!.onClick as () => void)();
    expect(navigate).toHaveBeenCalledWith('/invoices');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the mobile drawer when tapping a page link inside a section', async () => {
    const { elements, onClose } = await renderSidebarTree('/analytics', 'reports');
    const gstr1Link = elements.find((el) => el.props?.to === '/gstr1');
    expect(gstr1Link).toBeDefined();
    (gstr1Link!.props!.onClick as () => void)();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('toggles the current section without closing the drawer', async () => {
    const { elements, navigate, onClose, toggleSection } = await renderSidebarTree('/analytics');
    const button = elements.find((el) => el.props?.['aria-controls'] === 'nav-section-reports');
    expect(button).toBeDefined();
    (button!.props!.onClick as () => void)();
    expect(navigate).not.toHaveBeenCalled();
    expect(toggleSection).toHaveBeenCalledWith('reports');
    expect(onClose).not.toHaveBeenCalled();
  });
});
