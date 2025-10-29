Test run deliverables

Overview
- This workspace contains Playwright tests and artifacts for the QR authentication/contact tests.
- Key artifact locations (relative to repository root):
  - evidence/api-responses/  -> per-request JSONs (includes responseTimeMs)
  - evidence/api-response-times.csv -> aggregated timings CSV
  - evidence/screenshots/ -> screenshots captured during tests
  - evidence/contact-table-validation.png -> highlighted validation screenshot
  - test-results/ -> Playwright run artifacts (videos, trace.zip, screenshots)
  - playwright-report/ -> Playwright HTML report
  - allure-report/ -> Allure HTML report (if generated)

How response times were captured
- The tests use a small timed request wrapper (timedRequestClient) to measure durations for important API calls.
- Each saved API response JSON in evidence/api-responses/ includes responseTimeMs when available.
- The script scripts/aggregate-api-times.js produces evidence/api-response-times.csv summarizing response times per saved JSON.

How to open reports locally
- Playwright HTML report (interactive):
  npx playwright show-report
- Allure report (static HTML):
  npx allure open ./allure-report

How to regenerate CSV of API timings
- Run the aggregator script after a test run:
  node scripts/aggregate-api-times.js
- Output CSV: evidence/api-response-times.csv

Zip and share
- A packaged archive (test-report.zip) was created containing evidence/, test-results/, and playwright-report/.


