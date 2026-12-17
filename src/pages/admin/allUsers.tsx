import { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import type { HTMLAttributes, ThHTMLAttributes } from 'react';
import { Button, Checkbox, Dropdown, Input, Spin, Table, Tag, Tooltip, Typography } from 'antd';
import type { ColumnsType, SortOrder } from 'antd/es/table/interface';
import { FilterOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import styled from 'styled-components';
import useCommonStore from '../../stores/common';
import { useIsMobile } from '../../hooks/useIsMobile';
import { usePersistentState } from '../../hooks/usePersistentState';
import { isStaff } from '../../utils/staff';
import { StaffOnlyState } from '../../components/listStates';
import { AdminAppClient, AdminUserRow, AdminUsersResult, listAllUsers } from '../../services/admin';
import { dateTimeWhen, dateWhen } from '../../utils/when';

// Admin → "List All Users" (telelab parity: client/src/pages/home/users.tsx). The live-mode
// "Rooms Visited / Rooms Created" columns are dropped — this app has no rooms — leaving the
// identity + activity columns. The header tallies registrations by role like telelab did.

// Keep the copy affordances quiet: neutral gray (not antd's primary blue) and revealed only
// when the row is hovered, so the table reads cleanly at rest.
const TableWrapper = styled.div`
  .copy-cell {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .copy-cell-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .copy-cell > .ant-typography {
    flex-shrink: 0;
  }

  /* The empty last column that takes the spare width once Email has a dragged one. */
  .ant-table .spare-col {
    padding: 0 !important;
  }

  /* A column's right edge drags its width (ResizableTitle). */
  .ant-table-thead > tr > th.resizable-th {
    position: relative;
  }
  .col-resize-handle {
    position: absolute;
    top: 0;
    right: -5px;
    width: 10px;
    height: 100%;
    cursor: col-resize;
    z-index: 1;
    touch-action: none;
  }
  .col-resize-handle::after {
    content: '';
    position: absolute;
    top: 25%;
    bottom: 25%;
    left: 4px;
    width: 2px;
    border-radius: 1px;
    background: transparent;
    transition: background-color 0.15s;
  }
  .col-resize-handle:hover::after,
  .col-resize-handle.dragging::after {
    background: var(--ifi-teal);
  }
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

// A text cell with its copy button: the text takes the column's width and is cut with an ellipsis only
// when it does not fit, the button always after it. CSS rather than Typography's `ellipsis`, which with
// `copyable` measures in script against the text's own box and so stays cut after the column is
// dragged wider. forwardRef, because the name cell sits inside a Tooltip.
const CopyCell = forwardRef<HTMLSpanElement, { text: string } & HTMLAttributes<HTMLSpanElement>>(
  ({ text, ...rest }, ref) => (
    <span ref={ref} className="copy-cell" {...rest}>
      <span className="copy-cell-text">{text}</span>
      <Typography.Text copyable={{ text }} />
    </span>
  ),
);
CopyCell.displayName = 'CopyCell';

// The name cell's tooltip: the account's System ID, copyable. A light tooltip, so the copy icon and the
// monospace id read as they do on the page.
const SystemIdTip = ({ id }: { id: string }) => (
  <div style={{ color: 'rgba(0, 0, 0, 0.88)' }}>
    <div style={{ fontSize: 11, color: 'rgba(0, 0, 0, 0.45)' }}>System ID</div>
    <Typography.Text copyable={{ text: id }} style={{ fontFamily: 'monospace', fontSize: 12 }}>
      {id}
    </Typography.Text>
  </div>
);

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

// A header cell whose right edge drags the column's width. The table's own header cell, plus a handle;
// columns without onResize (none here) render as they were. A drag that ends over the header would
// otherwise arrive there as a click and flip the sort, so the click right after a drag is swallowed.
const MIN_COL_WIDTH = 60;
// The column that takes the page's spare width (see sortedColumns).
const SPARE_ROOM_KEY = 'email';
// A drag starts from the width the column is drawn at, which for the column that takes the spare room
// is not a number the column carries. A double-click on the edge gives the column its default back.
type ResizableTitleProps = ThHTMLAttributes<HTMLTableCellElement> & {
  onResize?: (width: number) => void;
  onResetWidth?: () => void;
};
const ResizableTitle = ({ onResize, onResetWidth, className, children, ...rest }: ResizableTitleProps) => {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; width: number } | null>(null);
  if (!onResize) {
    return (
      <th className={className} {...rest}>
        {children}
      </th>
    );
  }
  return (
    <th className={`${className ?? ''} resizable-th`} {...rest}>
      {children}
      <span
        className={`col-resize-handle${dragging ? ' dragging' : ''}`}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onResetWidth?.();
        }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          const th = e.currentTarget.parentElement;
          start.current = { x: e.clientX, width: th ? th.getBoundingClientRect().width : MIN_COL_WIDTH };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!start.current) return;
          onResize(Math.max(MIN_COL_WIDTH, Math.round(start.current.width + e.clientX - start.current.x)));
        }}
        onPointerUp={() => {
          if (!start.current) return;
          start.current = null;
          setDragging(false);
          const swallow = (ev: MouseEvent) => ev.stopPropagation();
          window.addEventListener('click', swallow, { capture: true, once: true });
          setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
        }}
      />
    </th>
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

const stampText = (ms: number | null) => (ms ? dateTimeWhen(ms) : 'never');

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

const PLATFORM_NAMES: Record<string, string> = { android: 'Android', ios: 'iOS' };

// "3.2.0" < "3.10.0": numeric part by part. A row with no recorded version sorts below every version.
function compareVersions(a: AdminAppClient | null, b: AdminAppClient | null): number {
  if (!a || !b) return (a ? 1 : 0) - (b ? 1 : 0);
  const pa = a.version.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.version.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return (parseInt(a.build ?? '', 10) || 0) - (parseInt(b.build ?? '', 10) || 0);
}

const columns: ColumnsType<AdminUserRow> = [
  {
    title: 'Name',
    dataIndex: 'displayName',
    key: 'displayName',
    width: 150,
    sorter: (a, b) => a.displayName.localeCompare(b.displayName),
    ellipsis: true,
    // The System ID (users/{id}.id, the mongoId) has no column of its own: hovering the name shows it,
    // copyable — the tooltip stays open while the pointer moves onto it.
    render: (name: string, row) => (
      <Tooltip color="#fff" title={<SystemIdTip id={row.id} />} placement="topLeft">
        {name ? <CopyCell text={name} /> : <Typography.Text type="secondary">—</Typography.Text>}
      </Tooltip>
    ),
  },
  {
    title: 'Email',
    dataIndex: 'email',
    key: 'email',
    width: 220,
    ellipsis: true,
    render: (email: string) =>
      email ? <CopyCell text={email} /> : <Typography.Text type="secondary">—</Typography.Text>,
  },
  {
    title: 'Join Date',
    dataIndex: 'createdAtMillis',
    key: 'createdAtMillis',
    width: 120,
    render: (ms: number | null) => (ms ? dateWhen(ms) : ''),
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
            {dateWhen(ms)}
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
    title: 'App Version',
    dataIndex: 'lastAppClient',
    key: 'lastAppClient',
    width: 130,
    // The app build that last stamped users/{id}.lastAppSignIn (users/{id}.lastAppClient), written
    // since 2026-12-17: an account last seen on an older build, or never in the app, shows a dash.
    // The build number is in the tooltip.
    render: (client: AdminAppClient | null) =>
      client ? (
        <Tooltip title={client.build ? `Build ${client.build}` : 'Build not recorded'}>
          <span>
            {client.version}
            {client.platform && (
              <Typography.Text type="secondary">
                {' '}
                · {PLATFORM_NAMES[client.platform] ?? client.platform}
              </Typography.Text>
            )}
          </span>
        </Tooltip>
      ) : (
        <Typography.Text type="secondary">—</Typography.Text>
      ),
    sorter: (a, b) => compareVersions(a.lastAppClient, b.lastAppClient),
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

// Phone subset: keep the identity + headline-activity columns (Name, Email, Clips) and drop the
// low-priority ones (Join Date, Last Activity, App Version, Comments) so the table fits without a
// long horizontal scroll. Picked by key from the full set above so every render fn / sorter / copy
// affordance is reused unchanged.
const MOBILE_COLUMN_KEYS = ['displayName', 'email', 'clips'];
const mobileColumns: ColumnsType<AdminUserRow> = columns.filter((c) => MOBILE_COLUMN_KEYS.includes(c.key as string));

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
  // Column widths the user dragged, by column key; a column not in here keeps its default width.
  const [colWidths, setColWidths] = usePersistentState<Record<string, number>>('admin.users.colWidths', {});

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
  //
  // Spare room: when the page is wider than the columns, a table whose every column has a width
  // stretches all of them in proportion, and a date column ends up twice as wide as its date. So one
  // column takes all of it instead: Email, which has no width until it is dragged; once it has one, an
  // empty last column does. A double-click on a column's edge forgets its dragged width.
  const { sortedColumns, scrollX } = useMemo(() => {
    const emailSized = colWidths[SPARE_ROOM_KEY] != null;
    let scrollX = 0;
    const cols: ColumnsType<AdminUserRow> = (isMobile ? mobileColumns : columns).map((c) => {
      const key = c.key as string;
      const width = colWidths[key] ?? (c.width as number);
      scrollX += width;
      return {
        ...c,
        width: key === SPARE_ROOM_KEY && !emailSized ? undefined : width,
        sortOrder: c.key === sort.key ? sort.order : null,
        onHeaderCell: () =>
          ({
            onResize: (w: number) => setColWidths((prev) => ({ ...prev, [key]: w })),
            onResetWidth: () =>
              setColWidths((prev) => {
                const { [key]: _gone, ...rest } = prev;
                return rest;
              }),
          }) as ResizableTitleProps,
      };
    });
    if (emailSized) cols.push({ key: '_spare', className: 'spare-col' });
    // Numeric min-width (sum of column widths, Email at its default or dragged width) so antd confines
    // horizontal scrolling to the table's own container on narrow screens, instead of letting the table
    // overflow the page; it follows the drags.
    return { sortedColumns: cols, scrollX };
  }, [isMobile, sort, colWidths, setColWidths]);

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
          // Phones get the reduced 3-column set; desktop keeps all 7 columns.
          columns={sortedColumns}
          dataSource={rows}
          size="middle"
          components={{ header: { cell: ResizableTitle } }}
          scroll={{ x: scrollX }}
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
