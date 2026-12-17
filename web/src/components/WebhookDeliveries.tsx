import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ApiError, api, query } from '../lib/api';
import { Alert, Button, EmptyState, Spinner } from './ui';
import { table } from './design';
import type { Paginated, WebhookDelivery } from '../lib/types';

/**
 * FR-12.10 - an app's webhook delivery log, showing only what has not arrived by
 * default so a failure is not buried. The tracker retries by itself for 24
 * hours; this is where an administrator sees what did not arrive, and why.
 */
export function WebhookDeliveries({ applicationId }: { applicationId: number }) {
  const [failedOnly, setFailedOnly] = useState(true);
  const [page, setPage] = useState(1);

  const deliveries = useQuery({
    queryKey: ['integration', applicationId, 'deliveries', failedOnly, page],
    queryFn: () =>
      api.get<Paginated<WebhookDelivery>>(
        // `query` drops false, which is the server's default.
        `/admin/applications/${applicationId}/webhook-deliveries${query({ failedOnly, page })}`,
      ),
  });

  const rows = deliveries.data?.data ?? [];
  const lastPage = deliveries.data?.meta.lastPage ?? 1;

  let body;
  if (deliveries.isLoading) {
    body = <Spinner label="Loading deliveries" />;
  } else if (deliveries.isError) {
    body = (
      <Alert tone="error">
        {deliveries.error instanceof ApiError
          ? deliveries.error.message
          : 'Could not load the delivery log.'}
      </Alert>
    );
  } else if (rows.length === 0) {
    body = <EmptyState title={failedOnly ? 'Nothing is waiting or has failed' : 'Nothing sent yet'} />;
  } else {
    body = (
      <div className="table-scroll">
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className={table.head}>
              <th className={table.headCell}>When</th>
              <th className={table.headCell}>Event</th>
              <th className={table.headCell}>Issue</th>
              <th className={table.headCell}>Attempts</th>
              <th className={table.headCell}>State</th>
              <th className="pb-2 font-semibold">Last answer</th>
            </tr>
          </thead>
          <tbody className={table.body}>
            {rows.map((row) => (
              <tr key={row.id} className={table.row}>
                <td className="py-2 pr-3 align-top text-xs">
                  {format(new Date(row.createdAt), 'd MMM yyyy, HH:mm')}
                </td>
                <td className="py-2 pr-3 align-top font-mono text-xs">{row.event}</td>
                <td className="py-2 pr-3 align-top font-mono text-xs">
                  {row.payload.issueNumber ?? '-'}
                </td>
                <td className="py-2 pr-3 align-top">{row.attempts}</td>
                <td className="py-2 pr-3 align-top text-xs">
                  {row.deliveredAt ? (
                    'Delivered'
                  ) : row.nextAttemptAt ? (
                    `Next try ${format(new Date(row.nextAttemptAt), 'd MMM, HH:mm')}`
                  ) : (
                    <span className="font-semibold text-red-700">Failed, given up</span>
                  )}
                </td>
                <td className="py-2 align-top text-xs text-slate-600">{row.lastStatus ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className="space-y-3 border-t border-[#E3E8EB] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-900">Webhook deliveries</h3>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 rounded border-[#E3E8EB] accent-primary"
              checked={failedOnly}
              onChange={(event) => {
                setFailedOnly(event.target.checked);
                setPage(1);
              }}
            />
            Only those not delivered
          </label>
          <Button type="button" size="sm" onClick={() => void deliveries.refetch()}>
            Refresh
          </Button>
        </div>
      </div>

      {body}

      {lastPage > 1 && (
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Button type="button" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          Page {page} of {lastPage}
          <Button
            type="button"
            size="sm"
            disabled={page >= lastPage}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </section>
  );
}
