import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Dropdown, Input, Spin, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType, SortOrder } from 'antd/es/table/interface';
import { FilterOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import dayjs from 'dayjs';
import useCommonStore from '../../stores/common';
import { useIsMobile } from '../../hooks/useIsMobile';
import { usePersistentState } from '../../hooks/usePersistentState';
import { isStaff } from '../../utils/staff';
import { StaffOnlyState } from '../../components/listStates';
import { AdminUserRow, AdminUsersResult, listAllUsers } from '../../services/admin';

// Admin → "List All Users" (telelab parity: client/src/pages/home/users.tsx). The live-mode
// "Rooms Visited / Rooms Created" columns are dropped — this app has no rooms — leaving the
// identity + activity columns. The header tallies registrations by role like telelab did.

// Keep the copy affordances quiet: neutral gray (not antd's primary blue) and revealed only
// when the row is hovered, so the table reads cleanly at rest.
const TableWrapper = styled.div`
  .ant-typography-copy {
    color: rgba(0, 0, 0, 0.35);
    opacity: 0;
    transition: opacity 0.2s;
  }
  .ant-typography-copy:hover {
    color: rgba(0, 0, 0, 0.65);
  }
  .ant-table-row:hover .ant-typography-copy {
    opacity: 1;
  }

  /* Clips count drills into the user's experiments — quiet at rest, highlighted + underlined on hover. */
  .clips-link {
    cursor: pointer;
    color: inherit;
    padding: 0 4px;
    border-radius: 4px;
    transition:
      color 0.2s,
      background-color 0.2s;
  }
  .clips-link:hover,
  .clips-link:focus-visible {
    color: var(--ifi-teal);
    text-decoration: underline;
    background-color: rgba(0, 140, 140, 0.08);
    outline: none;
  }
`;

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

// A user's clip count, clickable when non-zero: navigates to that owner's experiment list. Its own
// component so it can call useNavigate while the columns stay a module-level constant. Rendered as a
// keyboard-accessible span (role/tabIndex/onKeyDown) rather than an hrefless anchor.
const ClipsCell = ({ row }: { row: AdminUserRow }) => {
  const navigate = useNavigate();
  if (!row.clips) return <>{row.clips}</>;
  const open = () => navigate(`/admin/users/${row.id}/experiments`, { state: { displayName: row.displayName } });
  return (
    <span
      className="clips-link"
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
    >
      {row.clips}
    </span>
  );
};

// The page's working state, kept for as long as the tab lives (not across reloads): opening a user's
// recordings and coming back finds the same sort, search, page and page size, and the table drawn at
// once from the last load (refreshed quietly behind it), so ScrollMemory can put the scroll back where
// it was instead of chasing a spinner while the whole registry is read again.
type SortState = { key: string; order: SortOrder };
const DEFAULT_SORT: SortState = { key: 'lastActivityMillis', order: 'descend' };
const memory: {
  result: AdminUsersResult | null;
  term: string;
  sort: SortState;
  page: number;
  pageSize: number;
} = { result: null, term: '', sort: DEFAULT_SORT, page: 1, pageSize: 20 };

// "1 student" / "3 students" — naive +s plural is fine for these role nouns ('other' -> 'others').
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

const ROLE_COLORS: Record<string, string> = {
  student: 'blue',
  teacher: 'green',
  admin: 'red',
  host: 'purple',
  researcher: 'gold',
  other: 'default',
};

const stampText = (ms: number | null) => (ms ? dayjs(ms).format('MM/DD/YYYY HH:mm') : 'never');

function signInTooltip(row: AdminUserRow) {
  if (row.lastWebSignInMillis == null && row.lastAppSignInMillis == null) {
    return 'No sign-in recorded: newest experiment edit or comment';
  }
  return (
    <>
      <div>Web: {stampText(row.lastWebSignInMillis)}</div>
      <div>App: {stampText(row.lastAppSignInMillis)}</div>
    </>
  );
}

const columns: ColumnsType<AdminUserRow> = [
  {
    title: 'System ID',
    dataIndex: 'id',
    key: 'id',
    width: 200,
    render: (id: string) => (
      <Typography.Text type="secondary" copyable={{ text: id }} style={{ fontFamily: 'monospace', fontSize: 12 }}>
        {id}
      </Typography.Text>
    ),
  },
  {
    title: 'Name',
    dataIndex: 'displayName',
    key: 'displayName',
    width: 150,
    sorter: (a, b) => a.displayName.localeCompare(b.displayName),
    ellipsis: true,
    render: (name: string) =>
      name ? (
        <Typography.Text copyable={{ text: name }} ellipsis>
          {name}
        </Typography.Text>
      ) : (
        <Typography.Text type="secondary">—</Typography.Text>
      ),
  },
  {
    title: 'Email',
    dataIndex: 'email',
    key: 'email',
    width: 220,
    ellipsis: true,
    render: (email: string) =>
      email ? (
        <Typography.Text copyable={{ text: email }} ellipsis>
          {email}
        </Typography.Text>
      ) : (
        <Typography.Text type="secondary">—</Typography.Text>
      ),
  },
  {
    title: 'Role',
    dataIndex: 'role',
    key: 'role',
    width: 110,
    render: (r: string) => <Tag color={ROLE_COLORS[r] ?? 'default'}>{cap(r)}</Tag>,
    sorter: (a, b) => a.role.localeCompare(b.role),
  },
  {
    title: 'Join Date',
    dataIndex: 'createdAtMillis',
    key: 'createdAtMillis',
    width: 120,
    render: (ms: number | null) => (ms ? dayjs(ms).format('MM/DD/YYYY') : ''),
    sorter: (a, b) => (a.createdAtMillis ?? 0) - (b.createdAtMillis ?? 0),
  },
  {
    title: 'Last Activity',
    dataIndex: 'lastActivityMillis',
    key: 'lastActivityMillis',
    width: 175,
    // The user's newest recorded sign-in, marked with where it happened: the website stamps
    // users/{id}.lastSignIn, the app users/{id}.lastAppSignIn (sign-in, startup, back to the
    // foreground). With neither, the newest experiment edit or comment stands in, unmarked.
    // A dash means none of these exists. Hovering shows both stamps to the minute.
    render: (ms: number | null, row) =>
      ms ? (
        <Tooltip title={signInTooltip(row)}>
          <span>
            {dayjs(ms).format('MM/DD/YYYY')}
            {row.lastActivityVia && (
              <Tag
                color={row.lastActivityVia === 'app' ? 'purple' : 'geekblue'}
                bordered={false}
                style={{ marginInlineStart: 6, marginInlineEnd: 0 }}
              >
                {row.lastActivityVia === 'app' ? 'App' : 'Web'}
              </Tag>
            )}
          </span>
        </Tooltip>
      ) : (
        <Typography.Text type="secondary">—</Typography.Text>
      ),
    sorter: (a, b) => (a.lastActivityMillis ?? 0) - (b.lastActivityMillis ?? 0),
  },
  {
    title: 'Clips',
    dataIndex: 'clips',
    key: 'clips',
    align: 'right',
    width: 90,
    sorter: (a, b) => a.clips - b.clips,
    render: (_clips: number, record: AdminUserRow) => <ClipsCell row={record} />,
  },
  {
    title: 'Comments',
    dataIndex: 'comments',
    key: 'comments',
    align: 'right',
    width: 110,
    sorter: (a, b) => a.comments - b.comments,
  },
];

// Phone subset: keep the identity + headline-activity columns (Name, Email, Role, Clips) and drop the
// low-priority ones (System ID, Join Date, Last Activity, Comments) so the table fits without a forced
// 1175px horizontal scroll. Picked by key from the full set above so every render fn / sorter / copy
// affordance is reused unchanged.
const MOBILE_COLUMN_KEYS = ['displayName', 'email', 'role', 'clips'];
const mobileColumns: ColumnsType<AdminUserRow> = columns.filter((c) => MOBILE_COLUMN_KEYS.includes(c.key as string));
// scroll.x for the phone table = sum of the visible columns' widths (150 + 220 + 110 + 90).
const MOBILE_SCROLL_X = 570;

const AllUsers = () => {
  const user = useCommonStore((state) => state.user);
  const isMobile = useIsMobile();
  const [result, setResult] = useState<AdminUsersResult | null>(memory.result);
  const [loading, setLoading] = useState(!memory.result);
  const [term, setTerm] = useState(memory.term);
  const [sort, setSort] = useState<SortState>(memory.sort);
  const [page, setPage] = useState(memory.page);
  const [pageSize, setPageSize] = useState(memory.pageSize);
  // Role filter persists across visits (localStorage); the rest lives in `memory` above.
  const [roleFilter, setRoleFilter] = usePersistentState<string[]>('admin.users.roleFilter', []);

  useEffect(() => {
    memory.term = term;
    memory.sort = sort;
    memory.page = page;
    memory.pageSize = pageSize;
  }, [term, sort, page, pageSize]);

  useEffect(() => {
    if (!isStaff(user)) return;
    // With a previous load on screen, refresh it without the spinner.
    if (!memory.result) setLoading(true);
    listAllUsers()
      .then((r) => {
        memory.result = r;
        setResult(r);
      })
      .finally(() => setLoading(false));
  }, [user]);

  // The sort is the table's, held here so it can come back; the column whose key it names shows it.
  const sortedColumns = useMemo(
    () =>
      (isMobile ? mobileColumns : columns).map((c) => ({
        ...c,
        sortOrder: c.key === sort.key ? sort.order : null,
      })),
    [isMobile, sort],
  );

  // "594 users (541 students, 34 teachers) have registered." — generalized over whatever roles
  // are actually present so admins/researchers/etc. also show up.
  const summary = useMemo(() => {
    if (!result) return '';
    const total = result.users.length;
    const order = ['student', 'teacher', 'admin', 'host', 'researcher', 'other'];
    const present = Object.keys(result.roleCounts).sort(
      (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99),
    );
    const parts = present.map((r) => plural(result.roleCounts[r], r));
    return `${plural(total, 'user')}${parts.length ? ` (${parts.join(', ')})` : ''} have registered.`;
  }, [result]);

  // Role options for the filter dropdown — canonical order, each labelled with its registry count.
  const roleOptions = useMemo(() => {
    if (!result) return [];
    const order = ['student', 'teacher', 'admin', 'host', 'researcher', 'other'];
    return Object.keys(result.roleCounts)
      .sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
      .map((r) => ({ value: r, label: `${cap(r)} (${result.roleCounts[r]})` }));
  }, [result]);

  // Free-text search (name / email / role / system id) AND role filter, combined. Counts in the
  // summary above stay on the full registry; only the table rows are filtered.
  const rows = useMemo(() => {
    const all = result?.users ?? [];
    const q = term.trim().toLowerCase();
    return all.filter((u) => {
      if (roleFilter.length && !roleFilter.includes(u.role)) return false;
      if (q && ![u.displayName, u.email, u.role, u.id].some((f) => (f ?? '').toLowerCase().includes(q))) return false;
      return true;
    });
  }, [result, term, roleFilter]);

  if (!isStaff(user)) return <StaffOnlyState />;

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 80 }}>
        <Spin size="large" />
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1280, margin: '0 auto', padding: '8px 16px 24px' }}>
      <p style={{ textAlign: 'center', color: 'rgba(0,0,0,0.55)', margin: '8px 0 16px' }}>{summary}</p>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        <Input.Search
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setPage(1);
          }}
          allowClear
          // Full-width on phones so the search box doesn't overflow the row; fixed 420px on desktop.
          style={isMobile ? { width: '100%' } : { width: 420, maxWidth: '90vw' }}
          placeholder="Search by name, email, role, or system ID…"
        />
        <Dropdown
          trigger={['click']}
          popupRender={() => (
            <div
              style={{
                background: '#fff',
                borderRadius: 8,
                boxShadow: '0 6px 16px rgba(0,0,0,0.12)',
                padding: '10px 14px',
                minWidth: 160,
              }}
            >
              <Checkbox.Group
                value={roleFilter}
                onChange={(vals) => {
                  setRoleFilter(vals as string[]);
                  setPage(1);
                }}
                options={roleOptions}
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              />
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #f0f0f0', textAlign: 'right' }}>
                <Button
                  type="link"
                  size="small"
                  style={{ padding: 0 }}
                  disabled={!roleFilter.length}
                  onClick={() => {
                    setRoleFilter([]);
                    setPage(1);
                  }}
                >
                  Clear
                </Button>
              </div>
            </div>
          )}
        >
          <Button icon={<FilterOutlined />} type={roleFilter.length ? 'primary' : 'default'}>
            {roleFilter.length ? `Role (${roleFilter.length})` : 'Role'}
          </Button>
        </Dropdown>
      </div>
      <TableWrapper>
        <Table
          rowKey="id"
          // Phones get the reduced 4-column set; desktop keeps the full 8 columns.
          columns={sortedColumns}
          dataSource={rows}
          size="middle"
          // Numeric min-width (sum of column widths) so antd confines horizontal scrolling to the
          // table's own container on narrow screens, instead of letting the table overflow the page.
          // Phones use the narrower sum of the visible columns so there's no forced 1175px scroll.
          scroll={{ x: isMobile ? MOBILE_SCROLL_X : 1175 }}
          sortDirections={['descend', 'ascend']}
          onChange={(p, _filters, sorter, { action }) => {
            if (action === 'sort') {
              const s = Array.isArray(sorter) ? sorter[0] : sorter;
              setSort({ key: String(s?.columnKey ?? ''), order: s?.order ?? null });
              setPage(1);
              return;
            }
            setPage(p.current ?? 1);
            setPageSize(p.pageSize ?? 20);
          }}
          pagination={{
            current: page,
            pageSize,
            showSizeChanger: true,
            pageSizeOptions: ['10', '20', '50', '100'],
            showTotal: (t) => `${t} ${t === 1 ? 'user' : 'users'}`,
          }}
        />
      </TableWrapper>
    </div>
  );
};

export default AllUsers;
