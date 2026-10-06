import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { addMonths, format, startOfMonth, startOfWeek, addDays, isSameMonth } from 'date-fns';
import { toast } from 'sonner';
import { list, rpc } from '../services/data';
import { PageHeader, ErrorState, LoadingSkeleton } from '../components/ui';
import { can, friendlyError } from '../lib/permissions';
import { useAuth } from '../app/auth';
export default function Calendar() {
  const [month, setMonth] = useState(new Date()),
    [view, setView] = useState('Month'),
    [busy, setBusy] = useState(false);
  const qc = useQueryClient(),
    { grants } = useAuth();
  const query = useQuery({
    queryKey: ['calendar', format(month, 'yyyy-MM')],
    queryFn: async () => {
      const [p, w] = await Promise.all([
        list('pm_plans', { size: 500 }),
        list('work_orders', { size: 500 }),
      ]);
      return {
        events: [
          ...p.rows.map((r) => ({
            id: r.id,
            title: r.name,
            date: r.next_maintenance,
            path: '/maintenance/preventive/',
          })),
          ...w.rows.map((r) => ({
            id: r.id,
            title: r.code,
            date: r.scheduled_date,
            path: '/maintenance/work-orders/',
          })),
        ],
        limited: p.count > 500 || w.count > 500,
      };
    },
  });
  const start = startOfWeek(startOfMonth(month), { weekStartsOn: 1 });
  return (
    <>
      <PageHeader
        title="Maintenance calendar"
        description="Plan ahead. Keep every service on schedule."
      >
        {can(grants, 'pm_plans', 'create') && (
          <button
            className="primary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                const count = await rpc('generate_pm_orders');
                void qc.invalidateQueries();
                toast.success(String(count) + ' due work orders generated');
              } catch (e) {
                toast.error(friendlyError(e));
              } finally {
                setBusy(false);
              }
            }}
          >
            Generate due work orders
          </button>
        )}
      </PageHeader>
      <section className="panel padded">
        <div className="section-heading">
          <div className="actions">
            <button onClick={() => setMonth(addMonths(month, -1))}>← Previous</button>
            <h2>{format(month, 'MMMM yyyy')}</h2>
            <button onClick={() => setMonth(addMonths(month, 1))}>Next →</button>
          </div>
          <select aria-label="Calendar view" value={view} onChange={(e) => setView(e.target.value)}>
            <option>Month</option>
            <option>List</option>
          </select>
        </div>
        {query.isLoading ? (
          <LoadingSkeleton />
        ) : query.isError ? (
          <ErrorState />
        ) : (
          <>
            {query.data?.limited && (
              <p className="notice">
                Showing the first 500 records per type. Use the maintenance lists for the complete
                schedule.
              </p>
            )}
            {view === 'Month' ? (
              <div className="calendar">
                {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                  <b key={d}>{d}</b>
                ))}
                {Array.from({ length: 42 }, (_, i) => addDays(start, i)).map((day) => (
                  <div
                    key={day.toISOString()}
                    className={'calendar-day ' + (!isSameMonth(day, month) ? 'outside' : '')}
                  >
                    <span>{format(day, 'd')}</span>
                    {query.data?.events
                      .filter((e) => e.date === format(day, 'yyyy-MM-dd'))
                      .map((e) => (
                        <Link key={e.path + e.id} to={e.path + e.id}>
                          {e.title}
                        </Link>
                      ))}
                  </div>
                ))}
              </div>
            ) : (
              query.data?.events
                .filter((e) => String(e.date).startsWith(format(month, 'yyyy-MM')))
                .sort((a, b) => String(a.date).localeCompare(String(b.date)))
                .map((e) => (
                  <Link className="activity-row" key={e.path + e.id} to={e.path + e.id}>
                    {e.title}
                    <span>{e.date}</span>
                  </Link>
                ))
            )}
          </>
        )}
      </section>
    </>
  );
}
