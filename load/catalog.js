import http from 'k6/http';
import { sleep } from 'k6';
import exec from 'k6/execution';
import { Rate, Trend } from 'k6/metrics';

const reportsAndLists = new Trend('reports_and_lists_ms', true);
const errors = new Rate('catalog_errors');
const vus = Number(__ENV.VUS);
const thresholds = { catalog_errors: ['rate<0.01'] };
if (vus === 20) thresholds.reports_and_lists_ms = ['p(95)<500'];
export const options = {
  vus,
  duration: __ENV.DURATION || '3m',
  discardResponseBodies: true,
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(50)', 'p(95)', 'count'],
  thresholds,
};

const jobs = JSON.parse(__ENV.JOBS || '[]');
const report = [
  '/reports/disciplines?sessionId=' + __ENV.SESSION,
  '/reports/distribution?sessionId=' + __ENV.SESSION + '&disciplineId=' + __ENV.DISCIPLINE,
  '/reports/groups?sessionId=' + __ENV.SESSION + '&disciplineId=' + __ENV.DISCIPLINE,
];
const lists = ['/grades?sessionId=' + __ENV.SESSION + '&limit=50', '/imports?page=1&pageSize=20'];

export default function () {
  const index = exec.scenario.iterationInTest;
  const slot = index % 20;
  const kind = slot < 12 ? 'report' : slot < 17 ? 'list' : 'status';
  const position = Math.floor(index / 20) + slot;
  const path =
    kind === 'report'
      ? report[position % report.length]
      : kind === 'list'
        ? lists[position % lists.length]
        : '/imports/' + jobs[position % jobs.length];
  const response = http.get(__ENV.BASE_URL + '/api' + path, {
    headers: { Cookie: __ENV.AUTH_COOKIE },
    tags: { kind },
  });
  errors.add(response.status !== 200);
  if (kind !== 'status') reportsAndLists.add(response.timings.duration);
  sleep(1);
}

export function handleSummary(data) {
  return { [__ENV.RESULT_FILE]: JSON.stringify(data, null, 2) };
}
