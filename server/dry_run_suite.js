const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const http = require('http');
const app = require('./app');
const db = require('./config/db');
const { autoHealDatabase } = require('./utils/dbHealer');

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  bold: '\x1b[1m'
};

const results = {
  passed: 0,
  failed: 0,
  total: 0,
  suites: []
};

let currentSuite = null;

function startSuite(name) {
  currentSuite = { name, tests: [], passed: 0, failed: 0 };
  results.suites.push(currentSuite);
  console.log(`\n${colors.bold}${colors.cyan}======================================================================${colors.reset}`);
  console.log(`${colors.bold}${colors.cyan}  SUITE: ${name}${colors.reset}`);
  console.log(`${colors.bold}${colors.cyan}======================================================================${colors.reset}`);
}

async function runTest(description, fn) {
  results.total++;
  const testRecord = { description, passed: false, error: null };
  currentSuite.tests.push(testRecord);
  try {
    await fn();
    testRecord.passed = true;
    currentSuite.passed++;
    results.passed++;
    console.log(`  ${colors.green}✓ PASS:${colors.reset} ${description}`);
  } catch (err) {
    testRecord.passed = false;
    testRecord.error = err.message || String(err);
    currentSuite.failed++;
    results.failed++;
    console.log(`  ${colors.red}✗ FAIL:${colors.reset} ${description}`);
    console.log(`    ${colors.yellow}Error: ${err.message || err}${colors.reset}`);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message || 'Assertion failed');
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message || 'Assertion failed'}: expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`);
  }
}

async function request(baseUrl, path, options = {}) {
  const url = `${baseUrl}${path}`;
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const fetchOptions = {
    method: options.method || 'GET',
    headers,
  };
  if (options.body) {
    fetchOptions.body = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
  }
  const response = await fetch(url, fetchOptions);
  let json = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      json = await response.json();
    } catch {
      json = null;
    }
  } else {
    json = await response.text();
  }
  return {
    status: response.status,
    headers: response.headers,
    data: json
  };
}

async function runDryRun() {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`${colors.bold}${colors.blue}🚀 Comprehensive Dry Run Server active on ${baseUrl}${colors.reset}`);

  const createdIds = {
    item: null,
    itemSecondary: null,
    client: null,
    jobber: null,
    transporter: null,
    group: null,
    category: null,
    bill: null,
    purchase: null,
    payment: null
  };

  const DEL_PASS = process.env.DEL_PASS || process.env.del_pass || '2243';
  const LOGIN_PASS = process.env.login_pass || '2243';

  try {
    // ======================================================================
    // 1. SYSTEM, SECURITY & GATEWAY ROUTING
    // ======================================================================
    startSuite('1. System, Security & Gateway Routing');

    await runTest('1.1 Health check endpoint returns status 200 and OK', async () => {
      const res = await request(baseUrl, '/health');
      assertEqual(res.status, 200);
      assertEqual(res.data.status, 'OK');
    });

    await runTest('1.2 Frontend static build route responds with HTML index', async () => {
      const res = await request(baseUrl, '/order-summary');
      assertEqual(res.status, 200);
      assert(typeof res.data === 'string' && res.data.includes('<html'), 'Should serve index.html');
    });

    await runTest('1.3 Verify login password - Correct password', async () => {
      const res = await request(baseUrl, '/api/verify-login-pass', {
        method: 'POST',
        body: { password: LOGIN_PASS }
      });
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('1.4 Verify login password - Incorrect password rejected with 401', async () => {
      const res = await request(baseUrl, '/api/verify-login-pass', {
        method: 'POST',
        body: { password: 'wrong_password_xyz' }
      });
      assertEqual(res.status, 401);
      assertEqual(res.data.success, false);
    });

    await runTest('1.5 Verify login password - Empty password rejected with 401', async () => {
      const res = await request(baseUrl, '/api/verify-login-pass', {
        method: 'POST',
        body: { password: '' }
      });
      assertEqual(res.status, 401);
      assertEqual(res.data.success, false);
    });

    await runTest('1.6 Verify login password - SQL Injection payload handled safely', async () => {
      const res = await request(baseUrl, '/api/verify-login-pass', {
        method: 'POST',
        body: { password: "' OR '1'='1' --" }
      });
      assertEqual(res.status, 401);
      assertEqual(res.data.success, false);
    });

    await runTest('1.7 Verify master delete password - Correct password accepted', async () => {
      const res = await request(baseUrl, '/api/verify-delete-pass', {
        method: 'POST',
        body: { password: DEL_PASS }
      });
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('1.8 Verify master delete password - Incorrect password rejected with 401', async () => {
      const res = await request(baseUrl, '/api/verify-delete-pass', {
        method: 'POST',
        body: { password: 'bad_pass' }
      });
      assertEqual(res.status, 401);
      assertEqual(res.data.success, false);
    });

    await runTest('1.9 Unknown API address responds with 404 JSON', async () => {
      const res = await request(baseUrl, '/api/nonexistent-route-xyz');
      assertEqual(res.status, 404);
      assertEqual(res.data.success, false);
      assert(res.data.message.includes('Unknown API address'));
    });

    await runTest('1.10 System Backup/Restore concurrency lock (503)', async () => {
      global.isBackupRestoreRunning = true;
      try {
        const writeRes = await request(baseUrl, '/api/items', {
          method: 'POST',
          body: { name: 'SHOULD_BE_BLOCKED', rate: 10 }
        });
        assertEqual(writeRes.status, 503, 'Write request during restore must return 503');
        assert(writeRes.data.message.includes('being restored'));

        const passRes = await request(baseUrl, '/api/verify-login-pass', {
          method: 'POST',
          body: { password: LOGIN_PASS }
        });
        assertEqual(passRes.status, 200, 'Password check must pass even during restore lock');
      } finally {
        global.isBackupRestoreRunning = false;
      }
    });

    // ======================================================================
    // 2. MASTER MODULES: CRUD & INPUT SANITIZATION
    // ======================================================================
    startSuite('2. Master Modules (CRUD, Validation & Constraints)');

    await runTest('2.1 Items: Validate ID parameter rejection on non-numbers', async () => {
      const res = await request(baseUrl, '/api/items/invalid-id-string');
      assertEqual(res.status, 400);
      assert(res.data.message.includes('whole number'));
    });

    await runTest('2.2 Items: Validate ID parameter rejection on out-of-range integer', async () => {
      const res = await request(baseUrl, '/api/items/9999999999999');
      assertEqual(res.status, 400);
    });

    await runTest('2.3 Items: Create valid item with uppercase sanitization', async () => {
      const testItemName = `DRYRUN_BOLT_${Date.now()}`;
      const res = await request(baseUrl, '/api/items', {
        method: 'POST',
        body: {
          name: testItemName.toLowerCase(),
          rate: 45.5,
          stock: 100,
          open_stock: 100,
          min_stock: 10,
          conversion: 1,
          unit: 'pcs'
        }
      });
      assertEqual(res.status, 201);
      assertEqual(res.data.success, true);
      assert(res.data.data.id, 'Created item must have ID');
      assertEqual(res.data.data.name, testItemName.toUpperCase(), 'Item name must be UPPERCASE');
      createdIds.item = res.data.data.id;
    });

    await runTest('2.4 Items: Create duplicate item name rejection', async () => {
      const item = (await request(baseUrl, `/api/items/${createdIds.item}`)).data.data;
      const res = await request(baseUrl, '/api/items', {
        method: 'POST',
        body: {
          name: item.name,
          rate: 50,
          stock: 10
        }
      });
      assert(res.status === 400 || res.status === 409, 'Must reject duplicate item name');
      assertEqual(res.data.success, false);
    });

    await runTest('2.5 Items: Create secondary item for multi-item testing', async () => {
      const testItemName = `DRYRUN_NUT_${Date.now()}`;
      const res = await request(baseUrl, '/api/items', {
        method: 'POST',
        body: {
          name: testItemName,
          rate: 15.0,
          stock: 200,
          open_stock: 200,
          min_stock: 20,
          unit: 'PCS'
        }
      });
      assertEqual(res.status, 201);
      createdIds.itemSecondary = res.data.data.id;
    });

    await runTest('2.6 Items: Get item by ID and stock-check endpoint', async () => {
      const res = await request(baseUrl, `/api/items/${createdIds.item}`);
      assertEqual(res.status, 200);
      assertEqual(res.data.data.id, createdIds.item);

      const checkRes = await request(baseUrl, `/api/items/${createdIds.item}/stock-check`);
      assertEqual(checkRes.status, 200);
      assertEqual(checkRes.data.success, true);
    });

    await runTest('2.7 Items: Update item rate and min_stock', async () => {
      const res = await request(baseUrl, `/api/items/${createdIds.item}`, {
        method: 'PUT',
        body: {
          name: `DRYRUN_BOLT_${Date.now()}_UPD`,
          rate: 52.0,
          min_stock: 15
        }
      });
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('2.8 Items: Reject deletion without master delete password', async () => {
      const res = await request(baseUrl, `/api/items/${createdIds.itemSecondary}`, {
        method: 'DELETE',
        body: { password: 'wrong' }
      });
      assertEqual(res.status, 401);
      assertEqual(res.data.success, false);
    });

    await runTest('2.9 Clients: Create client with automatic uppercase conversion', async () => {
      const clientName = `dryrun_client_${Date.now()}`;
      const res = await request(baseUrl, '/api/clients', {
        method: 'POST',
        body: {
          name: clientName,
          street: '42 galaxy way',
          city: 'mumbai',
          shortform: 'dc',
          balance: 0,
          remark: 'dry run test client'
        }
      });
      assertEqual(res.status, 201);
      assertEqual(res.data.success, true);
      assert(res.data.data.id, 'Must return client ID');
      assertEqual(res.data.data.name, clientName.toUpperCase(), 'Client name must be UPPERCASE');
      assertEqual(res.data.data.city, 'MUMBAI', 'City must be UPPERCASE');
      createdIds.client = res.data.data.id;
    });

    await runTest('2.10 Clients: Get client by ID & list clients', async () => {
      const res = await request(baseUrl, `/api/clients/${createdIds.client}`);
      assertEqual(res.status, 200);
      assertEqual(res.data.data.id, createdIds.client);

      const listRes = await request(baseUrl, '/api/clients');
      assertEqual(listRes.status, 200);
      assert(Array.isArray(listRes.data.data), 'Expected array of clients');
    });

    await runTest('2.11 Clients: Reject create with empty name', async () => {
      const res = await request(baseUrl, '/api/clients', {
        method: 'POST',
        body: { name: '', city: 'Test' }
      });
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
    });

    await runTest('2.12 Jobbers: Create jobber and verify retrieval', async () => {
      const jobberName = `dryrun_jobber_${Date.now()}`;
      const res = await request(baseUrl, '/api/jobbers', {
        method: 'POST',
        body: { name: jobberName }
      });
      assertEqual(res.status, 201);
      assertEqual(res.data.success, true);
      assertEqual(res.data.data.name, jobberName.toUpperCase());
      createdIds.jobber = res.data.data.id;

      const getRes = await request(baseUrl, `/api/jobbers/${createdIds.jobber}`);
      assertEqual(getRes.status, 200);
      assertEqual(getRes.data.data.id, createdIds.jobber);
    });

    await runTest('2.13 Transporters: Create and retrieve transporter', async () => {
      const transName = `dryrun_trans_${Date.now()}`;
      const res = await request(baseUrl, '/api/transporters', {
        method: 'POST',
        body: { name: transName }
      });
      assertEqual(res.status, 201);
      assertEqual(res.data.success, true);
      createdIds.transporter = res.data.data.id;
    });

    await runTest('2.14 Groups: Create client group, assign member and fetch details', async () => {
      const grpRes = await request(baseUrl, '/api/groups', {
        method: 'POST',
        body: {
          name: `DRYRUN_GRP_${Date.now()}`,
          description: 'Dry run group description',
          members: [
            { member_type: 'client', member_id: createdIds.client }
          ]
        }
      });
      assertEqual(grpRes.status, 201);
      assertEqual(grpRes.data.success, true);
      createdIds.group = grpRes.data.data.id;

      const singleGrp = await request(baseUrl, `/api/groups/${createdIds.group}`);
      assertEqual(singleGrp.status, 200);
      assert(singleGrp.data.data.members.some(m => Number(m.member_id) === Number(createdIds.client)), 'Client member_id should match');
    });

    await runTest('2.15 Price Lists: Create category, assign item rates', async () => {
      const catRes = await request(baseUrl, '/api/price-list/categories', {
        method: 'POST',
        body: { category_name: `DRYRUN_CAT_${Date.now()}` }
      });
      assertEqual(catRes.status, 201);
      assertEqual(catRes.data.success, true);
      createdIds.category = catRes.data.data.id;

      const assignRes = await request(baseUrl, `/api/price-list/categories/${createdIds.category}/items`, {
        method: 'POST',
        body: {
          itemIds: [createdIds.item]
        }
      });
      assertEqual(assignRes.status, 200);
      assertEqual(assignRes.data.success, true);
    });

    // ======================================================================
    // 3. CORE TRANSACTIONS & STOCK INTEGRITY
    // ======================================================================
    startSuite('3. Core Transactions (Billing, Job Work, Payments & Stock)');

    let initialItemStock = 0;

    await runTest('3.1 Baseline stock check', async () => {
      const itemRes = await request(baseUrl, `/api/items/${createdIds.item}`);
      initialItemStock = Number(itemRes.data.data.stock);
      assert(!isNaN(initialItemStock), 'Item stock must be numeric');
    });

    await runTest('3.2 Billing: Next Challan format verification (<seq>/<MONTH>/<FY>)', async () => {
      const today = new Date().toISOString().split('T')[0];
      const res = await request(baseUrl, `/api/billing/next-challan?date=${today}`);
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
      const challan = res.data.challan_no;
      assert(/^\d+\/[A-Z]{3,4}\/\d{2}-\d{2}$/.test(challan), `Challan "${challan}" does not match format`);
    });

    await runTest('3.3 Billing: Anti-tamper math mismatch rejection', async () => {
      const today = new Date().toISOString().split('T')[0];
      const res = await request(baseUrl, '/api/billing', {
        method: 'POST',
        body: {
          client_id: createdIds.client,
          date: today,
          items: [{
            item_id: createdIds.item,
            quantity: 10,
            rate: 50.0,
            discount_amount: 0,
            total_amount: 999.00 // Mismatch: 10 * 50 != 999
          }],
          transport_charge: 0,
          packing_charge: 0,
          adjustment_amount: 0,
          discount_amount: 0,
          total_amount: 999.00,
          grand_total: 999.00
        }
      });
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
      assert(res.data.message.includes('does not match'));
    });

    await runTest('3.4 Billing: Reject bill with empty line items', async () => {
      const today = new Date().toISOString().split('T')[0];
      const res = await request(baseUrl, '/api/billing', {
        method: 'POST',
        body: {
          client_id: createdIds.client,
          date: today,
          items: [],
          grand_total: 0
        }
      });
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
    });

    await runTest('3.5 Billing: Create valid bill, verify stock decrement and ledger pending balance', async () => {
      const today = new Date().toISOString().split('T')[0];
      const qty = 12;
      const rate = 50.0;
      const rowTotal = qty * rate; // 600
      const transport = 50.0;
      const packing = 25.0;
      const grandTotal = rowTotal + transport + packing; // 675.00

      const res = await request(baseUrl, '/api/billing', {
        method: 'POST',
        body: {
          client_id: createdIds.client,
          date: today,
          items: [{
            item_id: createdIds.item,
            quantity: qty,
            rate: rate,
            discount_amount: 0,
            total_amount: rowTotal
          }],
          transport_charge: transport,
          packing_charge: packing,
          adjustment_amount: 0,
          discount_amount: 0,
          total_amount: rowTotal,
          grand_total: grandTotal,
          transporter_id: createdIds.transporter,
          remark: 'Dry run test invoice'
        }
      });
      assertEqual(res.status, 201);
      assertEqual(res.data.success, true);
      createdIds.bill = res.data.data.id;

      // Verify stock decremented
      const itemRes = await request(baseUrl, `/api/items/${createdIds.item}`);
      const newStock = Number(itemRes.data.data.stock);
      assertEqual(newStock, initialItemStock - qty, `Stock should decrease by ${qty}`);

      // Verify pending payment report reflects new bill
      const pendRes = await request(baseUrl, `/api/reports/pending-payment?client_id=${createdIds.client}&include_all=true`);
      assertEqual(pendRes.status, 200);
      assert(pendRes.data.data.length > 0, 'Party must appear in pending report');
      const partyRow = pendRes.data.data.find(p => Number(p.client_id) === Number(createdIds.client));
      assertEqual(Number(partyRow.pending_amount), grandTotal, `Pending amount must be ${grandTotal}`);
    });

    await runTest('3.6 Billing: Prevent deleting client while active bill exists (Foreign Key Protection)', async () => {
      const res = await request(baseUrl, `/api/clients/${createdIds.client}`, {
        method: 'DELETE',
        body: { password: DEL_PASS }
      });
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
      assert(res.data.message.includes('currently being used'), 'Expected FK constraint protection message');
    });

    await runTest('3.7 Job Work (Purchase): Next Challan format verification', async () => {
      const today = new Date().toISOString().split('T')[0];
      const res = await request(baseUrl, `/api/purchase/next-challan?date=${today}`);
      assertEqual(res.status, 200);
      assert(res.data.challan_no, 'Must return next challan number');
    });

    await runTest('3.8 Job Work (Purchase): Create entry and verify real-time stock increment', async () => {
      const today = new Date().toISOString().split('T')[0];
      const qty = 20;

      const beforeStock = Number((await request(baseUrl, `/api/items/${createdIds.item}`)).data.data.stock);

      const res = await request(baseUrl, '/api/purchase', {
        method: 'POST',
        body: {
          jobber_id: createdIds.jobber,
          date: today,
          items: [{
            item_id: createdIds.item,
            quantity: qty,
            rate: 20.0,
            amount: 400.0
          }],
          remark: 'Dry run job work received',
          request_id: `req-purchase-${Date.now()}`
        }
      });
      assertEqual(res.status, 201);
      assertEqual(res.data.success, true);
      createdIds.purchase = res.data.data.id;

      const afterStock = Number((await request(baseUrl, `/api/items/${createdIds.item}`)).data.data.stock);
      assertEqual(afterStock, beforeStock + qty, `Stock should increase by ${qty}`);
    });

    await runTest('3.9 Job Work: Request Idempotency (prevent duplicate submissions)', async () => {
      const today = new Date().toISOString().split('T')[0];
      const reqId = `idempotent-test-${Date.now()}`;
      const payload = {
        jobber_id: createdIds.jobber,
        date: today,
        items: [{ item_id: createdIds.item, quantity: 5, rate: 20, amount: 100 }],
        request_id: reqId
      };

      const firstRes = await request(baseUrl, '/api/purchase', { method: 'POST', body: payload });
      assertEqual(firstRes.status, 201);
      const duplicatePurchaseId = firstRes.data.data.id;

      // Re-send same request_id
      const secondRes = await request(baseUrl, '/api/purchase', { method: 'POST', body: payload });
      assertEqual(secondRes.status, 201);
      assertEqual(secondRes.data.data.duplicate, true, 'Second request must be recognized as duplicate');
      assertEqual(secondRes.data.data.id, duplicatePurchaseId, 'Duplicate must return existing record');

      // Clean up the duplicate purchase
      await request(baseUrl, `/api/purchase/${duplicatePurchaseId}`, {
        method: 'DELETE',
        body: { password: DEL_PASS }
      });
    });

    await runTest('3.10 Party Transactions: Create Direct Payment and verify pending amount deduction', async () => {
      const today = new Date().toISOString().split('T')[0];
      const payAmount = 250.0;

      const res = await request(baseUrl, '/api/party-transactions', {
        method: 'POST',
        body: {
          partyType: 'CLIENT',
          partyId: createdIds.client,
          transactionType: 'PAYMENT',
          date: today,
          amount: payAmount,
          paymentMode: 'CASH',
          remark: 'Dry run payment receipt'
        }
      });
      assertEqual(res.status, 201);
      assertEqual(res.data.success, true);
      createdIds.payment = res.data.data.id;

      // Verify pending balance is reduced by 250 (675 - 250 = 425)
      const pendRes = await request(baseUrl, `/api/reports/pending-payment?client_id=${createdIds.client}&include_all=true`);
      const partyRow = pendRes.data.data.find(p => Number(p.client_id) === Number(createdIds.client));
      assertEqual(Number(partyRow.pending_amount), 425.0, 'Pending amount must be 425');
    });

    await runTest('3.11 Party Transactions: Rejection of zero or negative amount', async () => {
      const today = new Date().toISOString().split('T')[0];
      const res = await request(baseUrl, '/api/party-transactions', {
        method: 'POST',
        body: {
          partyType: 'CLIENT',
          partyId: createdIds.client,
          transactionType: 'PAYMENT',
          date: today,
          amount: -100,
          paymentMode: 'CASH'
        }
      });
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
    });

    await runTest('3.12 Deletion Reversion: Delete payment restores pending balance', async () => {
      const res = await request(baseUrl, `/api/party-transactions/${createdIds.payment}`, {
        method: 'DELETE',
        body: { password: DEL_PASS }
      });
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);

      // Verify pending balance is restored to 675
      const pendRes = await request(baseUrl, `/api/reports/pending-payment?client_id=${createdIds.client}&include_all=true`);
      const partyRow = pendRes.data.data.find(p => Number(p.client_id) === Number(createdIds.client));
      assertEqual(Number(partyRow.pending_amount), 675.0, 'Pending amount must revert back to 675');
      createdIds.payment = null;
    });

    await runTest('3.13 Deletion Reversion: Delete purchase reverts item stock', async () => {
      const stockBefore = Number((await request(baseUrl, `/api/items/${createdIds.item}`)).data.data.stock);
      const res = await request(baseUrl, `/api/purchase/${createdIds.purchase}`, {
        method: 'DELETE',
        body: { password: DEL_PASS }
      });
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);

      const stockAfter = Number((await request(baseUrl, `/api/items/${createdIds.item}`)).data.data.stock);
      assertEqual(stockAfter, stockBefore - 20, 'Stock must decrease by 20 on purchase deletion');
      createdIds.purchase = null;
    });

    await runTest('3.14 Deletion Reversion: Delete bill restores stock & clears pending balance', async () => {
      const stockBefore = Number((await request(baseUrl, `/api/items/${createdIds.item}`)).data.data.stock);
      const res = await request(baseUrl, `/api/billing/${createdIds.bill}`, {
        method: 'DELETE',
        body: { password: DEL_PASS }
      });
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);

      const stockAfter = Number((await request(baseUrl, `/api/items/${createdIds.item}`)).data.data.stock);
      assertEqual(stockAfter, stockBefore + 12, 'Stock must increase back (+12) on bill deletion');

      const pendRes = await request(baseUrl, `/api/reports/pending-payment?client_id=${createdIds.client}&include_all=true`);
      const partyRow = pendRes.data.data.find(p => Number(p.client_id) === Number(createdIds.client));
      assertEqual(Number(partyRow.pending_amount), 0, 'Pending balance must revert back to 0');
      createdIds.bill = null;
    });

    // ======================================================================
    // 4. REPORTS ENGINE & RESILIENCY
    // ======================================================================
    startSuite('4. Reports Engine & Unexpected Inputs');

    await runTest('4.1 Dashboard low stock report', async () => {
      const res = await request(baseUrl, '/api/dashboard/low-stock');
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
      assert(Array.isArray(res.data.data), 'Expected array');
    });

    await runTest('4.2 Party Sales Report with valid range', async () => {
      const res = await request(baseUrl, '/api/reports/party-sales?from=2026-04-01&to=2026-11-24');
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('4.3 Group Sales Report', async () => {
      const res = await request(baseUrl, '/api/reports/group-sales?from=2026-04-01&to=2026-11-24');
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('4.4 Job Work Summary & Detail Reports', async () => {
      const res = await request(baseUrl, `/api/reports/job-work-summary?jobber_id=${createdIds.jobber}&from=2026-04-01&to=2026-11-24`);
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('4.5 Day Book Report with valid date', async () => {
      const today = new Date().toISOString().split('T')[0];
      const res = await request(baseUrl, `/api/reports/day-book?date=${today}`);
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('4.6 Day Book: Missing date parameter rejection', async () => {
      const res = await request(baseUrl, '/api/reports/day-book');
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
      assert(res.data.message.includes('date is required'));
    });

    await runTest('4.7 Party Stock Summary: Missing client_id parameter rejection', async () => {
      const res = await request(baseUrl, '/api/reports/party-stock-summary');
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
      assert(res.data.message.includes('client_id is required'));
    });

    await runTest('4.8 Party Ledger Detail: Missing dates rejection', async () => {
      const res = await request(baseUrl, `/api/reports/party-ledger-detail?client_id=${createdIds.client}`);
      assertEqual(res.status, 400);
      assertEqual(res.data.success, false);
      assert(res.data.message.includes('required'));
    });

    await runTest('4.9 Inverted date range (to < from) handles gracefully without crashing', async () => {
      const res = await request(baseUrl, '/api/reports/party-sales?from=2026-12-31&to=2026-01-01');
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
      assert(res.data.data.every(row => Number(row.total_amount) === 0), 'Every client total should be 0 in inverted range');
    });

    await runTest('4.10 SQL Injection attempts in query parameters handled safely', async () => {
      const maliciousClient = "1 OR 1=1; DROP TABLE items; --";
      const res = await request(baseUrl, `/api/reports/party-sales?client_id=${encodeURIComponent(maliciousClient)}`);
      assert(res.status === 200 || res.status === 400, 'Handled safely');
      
      const itemCheck = await request(baseUrl, '/api/items');
      assertEqual(itemCheck.status, 200, 'Items table must remain intact');
    });

    await runTest('4.11 Pending Payment and Total Payment Received Reports', async () => {
      const pendingRes = await request(baseUrl, '/api/reports/pending-payment?include_all=true');
      assertEqual(pendingRes.status, 200);
      assertEqual(pendingRes.data.success, true);

      const totalPayRes = await request(baseUrl, '/api/reports/total-payment-received?from=2026-04-01&to=2026-11-24');
      assertEqual(totalPayRes.status, 200);
      assertEqual(totalPayRes.data.success, true);
    });

    // ======================================================================
    // 5. AUDIT LOGS, BACKUP SETTINGS & AUTO-HEALING
    // ======================================================================
    startSuite('5. Audit Logs, Backup & Auto-Healing Resiliency');

    await runTest('5.1 Audit Logs: List entries and verify our actions were logged', async () => {
      const res = await request(baseUrl, '/api/audit-logs');
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
      assert(Array.isArray(res.data.rows), 'Expected audit log rows array');
      assert(res.data.total > 0, 'Expected recorded audit events');
    });

    await runTest('5.2 Audit Logs: Module counts and whoami endpoints', async () => {
      const countsRes = await request(baseUrl, '/api/audit-logs/counts');
      assertEqual(countsRes.status, 200);
      assertEqual(countsRes.data.success, true);

      const whoamiRes = await request(baseUrl, '/api/audit-logs/whoami');
      assertEqual(whoamiRes.status, 200);
      assertEqual(whoamiRes.data.success, true);
    });

    await runTest('5.3 Audit Logs: Stock movement audit list', async () => {
      const res = await request(baseUrl, '/api/audit-logs/stock-movements');
      assertEqual(res.status, 200);
      assertEqual(res.data.success, true);
    });

    await runTest('5.4 Backup Settings: Read settings and status', async () => {
      const res = await request(baseUrl, '/api/backup/settings');
      assertEqual(res.status, 200);
      assertEqual(typeof res.data.auto_backup_enabled, 'boolean');

      const statusRes = await request(baseUrl, '/api/backup/status');
      assertEqual(statusRes.status, 200);
      assert(statusRes.data.last_backup_file !== undefined, 'Expected last_backup_file property');
    });

    await runTest('5.5 Database Auto-Healing Idempotence: autoHealDatabase runs safely without errors', async () => {
      await autoHealDatabase(db.pool);
      const res = await request(baseUrl, '/api/items');
      assertEqual(res.status, 200);
    });

    // ======================================================================
    // 6. CLEAN UP TEST RECORDS
    // ======================================================================
    startSuite('6. Clean Up Test Records');

    await runTest('6.1 Clean up created master records', async () => {
      if (createdIds.category) {
        await request(baseUrl, `/api/price-list/categories/${createdIds.category}`, {
          method: 'DELETE',
          body: { password: DEL_PASS }
        });
      }
      if (createdIds.group) {
        await request(baseUrl, `/api/groups/${createdIds.group}`, {
          method: 'DELETE',
          body: { password: DEL_PASS }
        });
      }
      if (createdIds.transporter) {
        await request(baseUrl, `/api/transporters/${createdIds.transporter}`, {
          method: 'DELETE',
          body: { password: DEL_PASS }
        });
      }
      if (createdIds.jobber) {
        await request(baseUrl, `/api/jobbers/${createdIds.jobber}`, {
          method: 'DELETE',
          body: { password: DEL_PASS }
        });
      }
      if (createdIds.client) {
        await request(baseUrl, `/api/clients/${createdIds.client}`, {
          method: 'DELETE',
          body: { password: DEL_PASS }
        });
      }
      if (createdIds.item) {
        await request(baseUrl, `/api/items/${createdIds.item}`, {
          method: 'DELETE',
          body: { password: DEL_PASS }
        });
      }
      if (createdIds.itemSecondary) {
        await request(baseUrl, `/api/items/${createdIds.itemSecondary}`, {
          method: 'DELETE',
          body: { password: DEL_PASS }
        });
      }
    });

  } finally {
    server.close();
    await db.pool.end();
  }

  // ======================================================================
  // SUMMARY REPORT
  // ======================================================================
  console.log(`\n${colors.bold}${colors.cyan}======================================================================${colors.reset}`);
  console.log(`${colors.bold}${colors.cyan}                      DRY RUN SUMMARY REPORT                          ${colors.reset}`);
  console.log(`${colors.bold}${colors.cyan}======================================================================${colors.reset}`);
  console.log(`  Total Tests Run:  ${results.total}`);
  console.log(`  Passed:           ${colors.green}${results.passed}${colors.reset}`);
  console.log(`  Failed:           ${results.failed > 0 ? colors.red + results.failed : colors.green + '0'}${colors.reset}`);
  console.log(`  Pass Rate:        ${((results.passed / results.total) * 100).toFixed(1)}%\n`);

  results.suites.forEach(suite => {
    const icon = suite.failed === 0 ? `${colors.green}✓` : `${colors.red}✗`;
    console.log(`  ${icon} ${suite.name}: ${suite.passed}/${suite.tests.length} passed${colors.reset}`);
  });
  console.log(`${colors.bold}${colors.cyan}======================================================================${colors.reset}\n`);

  if (results.failed > 0) {
    process.exit(1);
  } else {
    process.exit(0);
  }
}

runDryRun().catch(err => {
  console.error('Fatal Dry Run Error:', err);
  process.exit(1);
});
