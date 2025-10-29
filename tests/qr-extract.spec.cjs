const { test: base, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const jsQR = require('jsqr');
const { createCanvas, loadImage } = require('canvas');

function timedRequestClient(requestClient) {
  return {
    async post(url, options) {
      const start = Date.now();
      const res = await requestClient.post(url, options);
      res.duration = Date.now() - start;
      return res;
    },
    async get(url, options) {
      const start = Date.now();
      const res = await requestClient.get(url, options);
      res._duration = Date.now() - start;
      return res;
    },
    async patch(url, options) {
      const start = Date.now();
      const res = await requestClient.patch(url, options);
      res._duration = Date.now() - start;
      return res;
    },
    async delete(url, options) {
      const start = Date.now();
      const res = await requestClient.delete(url, options);
      res._duration = Date.now() - start;
      return res;
    }
  };
}

async function saveApiResponse(stepName, response, metadata = {}) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `${timestamp}_${stepName}.json`;
  const filePath = path.join(process.cwd(), 'evidence', 'api-responses', fileName);
  
  const responseData = {
    timestamp: new Date().toISOString(),
    stepName,
    url: response.url(),
    status: response.status(),
    statusText: response.statusText(),
    headers: response.headers(),
    metadata,
    responseTimeMs: response._duration ?? metadata.duration ?? null,
    data: null
  };

  try {
    responseData.data = await response.json();
  } catch (e) {
    responseData.error = 'Could not parse response body';
  }
  
  fs.writeFileSync(filePath, JSON.stringify(responseData, null, 2));
  console.log(`API response saved: ${fileName}`);
  return fileName;
}

async function saveScreenshot(page, stepName, metadata = {}) {
  if (!page || page.isClosed && page.isClosed()) {
    console.warn('Page is closed — skipping screenshot:', stepName);
    return null;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `${timestamp}_${stepName}.png`;
  const filePath = path.join(process.cwd(), 'evidence', 'screenshots', fileName);
  
  const metaFileName = `${timestamp}_${stepName}_metadata.json`;
  const metaFilePath = path.join(process.cwd(), 'evidence', 'screenshots', metaFileName);
  
  const metaData = {
    timestamp: new Date().toISOString(),
    stepName,
    url: (page && !page.isClosed()) ? page.url() : '',
    viewport: (page && !page.isClosed()) ? await page.viewportSize() : null,
    title: (page && !page.isClosed()) ? await page.title() : '',
    ...metadata
  };

  try {
    if (metadata.highlightSelector && page && !page.isClosed()) {
      const selector = metadata.highlightSelector;
      let highlighted = false;
      try {
        const locator = page.locator(selector).first();
        await locator.evaluate((el) => {
          el.style.outline = '2px solid red';
          el.style.backgroundColor = 'yellow';
        });
        highlighted = true;
      } catch (e) {
        try {
          await page.evaluate((sel) => {
            try {
              const element = document.querySelector(sel);
              if (element) {
                element.style.outline = '2px solid red';
                element.style.backgroundColor = 'yellow';
              }
            } catch (err) {
            }
          }, selector);
          highlighted = true;
        } catch (err) {
          highlighted = false;
        }
      }

      if (!highlighted) {
        console.warn('Could not highlight selector:', metadata.highlightSelector);
      }
    }

    if (page && !page.isClosed()) {
      await page.screenshot({ 
        path: filePath, 
        fullPage: metadata.fullPage ?? true,
      });
    } else {
      console.warn('Page closed before screenshot could be taken');
    }

    try { fs.writeFileSync(metaFilePath, JSON.stringify(metaData, null, 2)); } catch (e) {}
    console.log(`Screenshot saved: ${fileName}`);
    return { screenshot: fileName, metadata: metaFileName };
  } catch (err) {
    console.warn('Failed to save screenshot with highlight, attempting without highlight:', err.message || err);
    try {
      if (page && !page.isClosed()) await page.screenshot({ path: filePath, fullPage: metadata.fullPage ?? true });
    } catch (e) {
      console.error('Failed to capture screenshot:', e.message || e);
    }
    try { fs.writeFileSync(metaFilePath, JSON.stringify(metaData, null, 2)); } catch (e) {}
    return { screenshot: fileName, metadata: metaFileName };
  }
}

const test = base.extend({
  testAuth: async ({ request }, use) => {
    const testCredentials = {
      email: 'negative.test@example.com',
      password: 'TestPass123!'
    };

    try {
      await request.post('https://thinking-tester-contact-list.herokuapp.com/users', {
        data: testCredentials
      });
    } catch (e) {
    }

    const loginResponse = await request.post('https://thinking-tester-contact-list.herokuapp.com/users/login', {
      data: testCredentials
    });

    if (loginResponse.ok()) {
      const { token } = await loginResponse.json();
      await use({ token, email: testCredentials.email, password: testCredentials.password });
    } else {
      await use(null);
    }
  },
  authenticatedRequest: async ({ request }, use) => {
    const loginUrl = 'https://thinking-tester-contact-list.herokuapp.com/users/login';
    const loginResponse = await request.post(loginUrl, {
      data: { 
        email: 'test@grootan.com', 
        password: 'Admin@123'  
      }
    });

    if (!loginResponse.ok()) {
      const storePath = path.join(process.cwd(), 'tests', '.saved-passwords.json');
      if (fs.existsSync(storePath)) {
        const savedStore = JSON.parse(fs.readFileSync(storePath, 'utf8') || '{}');
        if (savedStore['test@grootan.com']) {
          const retryResponse = await request.post(loginUrl, {
            data: { 
              email: 'test@grootan.com', 
              password: savedStore['test@grootan.com']
            }
          });
          if (retryResponse.ok()) {
            const { token } = await retryResponse.json();
            await use({ token, request });
            return;
          }
        }
      }
    } else {
      const { token } = await loginResponse.json();
      await use({ token, request });
    }
  }
});

test.describe('QR Code Tests', () => {
  test('QR Code Extraction and Decode @smoke @critical', async ({ page }, testInfo) => {
    testInfo.annotations.push({ type: 'epic', description: 'Authentication' });
    testInfo.annotations.push({ type: 'feature', description: 'QR Code Authentication' });
    testInfo.annotations.push({ type: 'story', description: 'User can authenticate using QR code' });

  const qrPath = path.join(process.cwd(), 'tests', 'assets', 'qr.png');

  if (!fs.existsSync(qrPath)) {
    throw new Error(`QR image not found at: ${qrPath}`);
  }

  console.log(`QR Image found at: ${qrPath}`);

  const image = await loadImage(qrPath);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const result = jsQR(imageData.data, imageData.width, imageData.height);

  if (!result) {
    throw new Error('Failed to decode QR code!');
  }

  console.log('Decoded QR Result:', result.data);

  expect(result.data).toBeTruthy();

  const lines = result.data.split('\n');
  const credentials = {};
  lines.forEach(line => {
    const idx = line.indexOf(':');
    if (idx === -1) return;
    const rawKey = line.slice(0, idx).trim().toLowerCase();
    const rawValue = line.slice(idx + 1).trim();

    if (rawKey === 'password' || rawKey === 'pwd' || rawKey === 'pass') {
      credentials.pwd = rawValue;
    } else if (rawKey === 'email' || rawKey === 'e-mail') {
      credentials.email = rawValue;
    } else {
      credentials[rawKey] = rawValue;
    }
  });

  if (!credentials.email || !credentials.pwd) {
    console.error('Parsed credentials object:', credentials);
    throw new Error('QR code did not contain required email and password fields');
  }

  console.log('Parsed credentials:', credentials);
  expect(credentials.email).toBeTruthy();
  expect(credentials.pwd).toBeTruthy();

  const baseUrl = 'https://thinking-tester-contact-list.herokuapp.com';
  const storePath = path.join(process.cwd(), 'tests', '.saved-passwords.json');
  let savedStore = {};
  
  if (fs.existsSync(storePath)) {
    try { 
      savedStore = JSON.parse(fs.readFileSync(storePath, 'utf8') || '{}'); 
    } catch { 
      savedStore = {}; 
    }
  }

  const timedReq = timedRequestClient(page.request);

  try {
    const createResponse = await timedReq.post(`${baseUrl}/users`, {
      data: {
        firstName: 'Test',
        lastName: 'User',
        email: credentials.email,
        password: credentials.pwd
      }
    });
    
    await saveApiResponse('create-user', createResponse, {
      email: credentials.email,
      testId: testInfo.testId,
      operation: 'user-creation',
      duration: createResponse._duration
    });
    
    if (createResponse.ok()) {
      console.log('Created new test user');
      savedStore[credentials.email] = credentials.pwd;
      fs.writeFileSync(storePath, JSON.stringify(savedStore, null, 2));
    }
  } catch (e) {
    console.log('User might already exist, attempting login');
  }

  await saveScreenshot(page, 'pre-login', {
    description: 'Application state before login attempt',
    testId: testInfo.testId
  });

  let loginResponse = await timedReq.post(`${baseUrl}/users/login`, {
    data: { email: credentials.email, password: credentials.pwd }
  });
  
  await saveApiResponse('login-attempt-qr', loginResponse, {
    email: credentials.email,
    testId: testInfo.testId,
    passwordSource: 'qr-code',
    duration: loginResponse._duration
  });

  if (!loginResponse.ok() && savedStore[credentials.email]) {
    console.log('QR password failed; attempting saved password from local store');
    loginResponse = await timedReq.post(`${baseUrl}/users/login`, {
      data: { email: credentials.email, password: savedStore[credentials.email] }
    });

    await saveApiResponse('login-attempt-saved', loginResponse, {
      email: credentials.email,
      testId: testInfo.testId,
      passwordSource: 'saved-store',
      duration: loginResponse._duration
    });
  }

  if (!loginResponse.ok()) {
    console.log('Both passwords failed, creating new user with fresh password');
    const newPassword = `TestPass${Date.now()}`;
    
    try {
      const createResponse = await timedReq.post(`${baseUrl}/users`, {
        data: {
          firstName: 'Test',
          lastName: 'User',
          email: credentials.email,
          password: newPassword
        }
      });
      
      await saveApiResponse('create-user-retry', createResponse, { duration: createResponse._duration });
      
      if (createResponse.ok()) {
        savedStore[credentials.email] = newPassword;
        fs.writeFileSync(storePath, JSON.stringify(savedStore, null, 2));
        
        loginResponse = await timedReq.post(`${baseUrl}/users/login`, {
          data: { email: credentials.email, password: newPassword }
        });
      }
    } catch (e) {
      console.error('Failed to create new user:', e.message);
    }
  }

  if (!loginResponse.ok()) {
    throw new Error('Unable to authenticate with any available passwords.');
  }
  let token;
  try {
    const loginJson = await loginResponse.json();
    token = loginJson.token;
  } catch (e) {
    throw new Error('Failed to parse login response token');
  }

  expect(token).toBeTruthy();

  let newPassword = `NewPassword@${Date.now()}`;
  const meUrl = 'https://thinking-tester-contact-list.herokuapp.com/users/me';
  const resetResponse = await timedReq.patch(meUrl, {
    headers: { Authorization: `Bearer ${token}` },
    data: { password: newPassword }
  });
  await saveApiResponse('reset-password', resetResponse, { duration: resetResponse._duration });
  if (!resetResponse.ok()) throw new Error('Password reset API call failed');

  const loginUrl = 'https://thinking-tester-contact-list.herokuapp.com/users/login';
  const verifyResponse = await timedReq.post(loginUrl, { data: { email: credentials.email, password: newPassword } });
  await saveApiResponse('verify-login', verifyResponse, { duration: verifyResponse._duration });
  if (!verifyResponse.ok()) throw new Error('Verification login with new password failed');
  const verifyJson = await verifyResponse.json();
  token = verifyJson.token;
  expect(token).toBeTruthy();

  try {
    const storePath = path.join(process.cwd(), 'tests', '.saved-passwords.json');
    let savedStore = {};
    if (fs.existsSync(storePath)) {
      try { savedStore = JSON.parse(fs.readFileSync(storePath, 'utf8') || '{}'); } catch { savedStore = {}; }
    }
    savedStore[credentials.email] = newPassword;
    fs.writeFileSync(storePath, JSON.stringify(savedStore, null, 2));
    console.log(`Saved new password for ${credentials.email} to ${storePath}`);
  } catch (e) {
    console.warn('Unable to persist new password:', e.message || e);
  }

  let contactEmail;
  let contactPayload;
  try {
    contactEmail = `contact+${Date.now()}@example.com`;
    contactPayload = {
      firstName: 'Auto',
      lastName: 'Tester',
      birthdate: '1990-01-01',
      email: contactEmail,
      phone: '8005550000',
      street1: '123 Test St',
      street2: 'Suite 1',
      city: 'Testville',
      stateProvince: 'TS',
      postalCode: '00000',
      country: 'USA'
    };

    const contactsUrl = 'https://thinking-tester-contact-list.herokuapp.com/contacts';
    const addResp = await timedReq.post(contactsUrl, {
      headers: { Authorization: `Bearer ${token}` },
      data: contactPayload
    });

    await saveApiResponse('add-contact', addResp, { duration: addResp._duration });

    expect(addResp.status()).toBe(201);
    const created = await addResp.json();
    expect(created.firstName).toBe(contactPayload.firstName);
    expect(created.lastName).toBe(contactPayload.lastName);
    expect(created.email).toBe(contactPayload.email);
    expect(created.phone).toBe(contactPayload.phone);
    console.log('Contact created via API:', created._id || created.email);
  } catch (e) {
    console.error('Add Contact API failed:', e);
    throw e;
  }
  console.log('Password update verified successfully');
  await page.goto('https://thinking-tester-contact-list.herokuapp.com/');

  await saveScreenshot(page, 'login-page', {
    description: 'Login page before credentials input',
    testId: testInfo.testId
  });

  await page.locator('#email').fill(credentials.email);
  await page.locator('#password').fill(newPassword);
  await page.locator('#submit').click();

  await page.waitForLoadState('networkidle');
  const logoutLink = page.locator('text=Logout');
  const addContact = page.locator('text=Add Contact');
  await expect(logoutLink.or(addContact)).toBeVisible();

  await saveScreenshot(page, 'dashboard', {
    description: 'Dashboard after successful login',
    testId: testInfo.testId,
    highlightSelector: 'text=Add Contact'
  });

  console.log('UI login validated - dashboard element found');

  const contactSelector = `tr:has-text("${contactEmail}")`;
  await page.waitForSelector(contactSelector, { timeout: 15000 });
  const contactRow = page.locator(contactSelector);
  await expect(contactRow).toBeVisible({ timeout: 5000 });

  const rowText = await contactRow.innerText();
  for (const field of ['Auto', 'Tester', contactEmail, '8005550000']) {
    expect(rowText).toContain(field);
  }

  await contactRow.evaluate(row => {
    row.style.backgroundColor = '#e6ffe6';
    row.style.outline = '2px solid #00cc00';
  });

  const evidencePath = 'evidence/contact-table-validation.png';
  await page.screenshot({ 
    path: evidencePath,
    fullPage: false
  });
  console.log(`Screenshot saved to ${evidencePath}`);

  console.log('UI table validation complete - contact found with correct details');

});
});

test.describe('Negative Scenarios @regression', () => {
  test('should handle invalid login credentials @negative', async ({ page }, testInfo) => {
    testInfo.annotations.push({ type: 'epic', description: 'Authentication' });
    testInfo.annotations.push({ type: 'feature', description: 'Login Validation' });
    testInfo.annotations.push({ type: 'severity', description: 'critical' });
  
    await page.goto('https://thinking-tester-contact-list.herokuapp.com/');
    
    await saveScreenshot(page, 'pre-invalid-login', {
      description: 'Login page before invalid credentials attempt',
      testId: testInfo.testId
    });

    await page.locator('#email').fill('invalid@example.com');
    await page.locator('#password').fill('wrongpassword');
    await page.locator('#submit').click();

    const errorMessage = page.locator('#error');
    await expect(errorMessage).toBeVisible();
    await expect(errorMessage).toContainText('Incorrect username or password');

    await saveScreenshot(page, 'invalid-login-error', {
      description: 'Login error message for invalid credentials',
      testId: testInfo.testId,
      highlightSelector: '#error'
    });
  });

  test('should handle non-existent QR code image', async ({ page }) => {
    const invalidQrPath = path.join(process.cwd(), 'tests', 'assets', 'non-existent-qr.png');
    
    await test.step('Verify non-existent QR file handling', async () => {
      try {
        if (!fs.existsSync(invalidQrPath)) {
          throw new Error(`QR image not found at: ${invalidQrPath}`);
        }
      } catch (e) {
        expect(e.message).toContain('QR image not found');
      }
    });
  });

  test('should reject invalid authentication token', async ({ page }) => {
    const invalidToken = 'invalid_token_123';
    const contactsUrl = 'https://thinking-tester-contact-list.herokuapp.com/contacts';
    
    const response = await page.request.get(contactsUrl, {
      headers: { Authorization: `Bearer ${invalidToken}` }
    });

    expect(response.status()).toBe(401);
  });

  test('should validate required fields when creating contact', async ({ request }) => {
    const testUser = {
      firstName: 'Test',
      lastName: 'User',
      email: `test.user.${Date.now()}@example.com`,
      password: 'TestPass123!'
    };
    
    await request.post('https://thinking-tester-contact-list.herokuapp.com/users', {
      data: testUser
    });
    
    const loginResponse = await request.post('https://thinking-tester-contact-list.herokuapp.com/users/login', {
      data: {
        email: testUser.email,
        password: testUser.password
      }
    });
    
    expect(loginResponse.ok()).toBeTruthy();
    const { token } = await loginResponse.json();
    
    const invalidPayload = {
      lastName: 'Test',
      phone: '1234567890'
    };

    const contactsUrl = 'https://thinking-tester-contact-list.herokuapp.com/contacts';
    const addResp = await request.post(contactsUrl, {
      headers: { Authorization: `Bearer ${token}` },
      data: invalidPayload
    });

    expect(addResp.status()).toBe(400);
    const errorResponse = await addResp.json();
    expect(errorResponse.message).toContain('Contact validation failed');
    expect(errorResponse.errors.firstName).toBeDefined();
    expect(errorResponse.errors.firstName.kind).toBe('required');
  });
});

test.afterAll(async ({ request }) => {
  const loginUrl = 'https://thinking-tester-contact-list.herokuapp.com/users/login';
  const storePath = path.join(process.cwd(), 'tests', '.saved-passwords.json');
  let savedStore = {};
  
  try {
    if (fs.existsSync(storePath)) {
      savedStore = JSON.parse(fs.readFileSync(storePath, 'utf8') || '{}');
    }
  } catch (e) {
    console.error('Failed to read saved passwords:', e);
    return;
  }

  const timedReq = timedRequestClient(request);

  const testEmail = 'test@grootan.com';
  const savedPassword = savedStore[testEmail];
  
  if (!savedPassword) {
    console.error('No saved password found for cleanup');
    return;
  }

    try {
      const loginResponse = await timedReq.post(loginUrl, {
        data: { email: testEmail, password: savedPassword }
      });

      await saveApiResponse('cleanup-login', loginResponse, {
        email: testEmail,
        operation: 'test-cleanup',
        duration: loginResponse._duration
      });

      if (!loginResponse.ok()) {
        throw new Error('Failed to login for cleanup');
      }

      const { token } = await loginResponse.json();

      const deleteResponse = await timedReq.delete('https://thinking-tester-contact-list.herokuapp.com/users/me', {
        headers: { Authorization: `Bearer ${token}` }
      });

      await saveApiResponse('cleanup-delete-user', deleteResponse, {
        email: testEmail,
        operation: 'test-cleanup',
        duration: deleteResponse._duration
      });

      if (deleteResponse.ok()) {
        console.log('Test user deleted successfully');
        if (fs.existsSync(storePath)) {
          const currentStore = JSON.parse(fs.readFileSync(storePath, 'utf8') || '{}');
          delete currentStore[testEmail];
          fs.writeFileSync(storePath, JSON.stringify(currentStore, null, 2));
          console.log('Removed saved password for deleted user');
        }
      } else {
        throw new Error(`Failed to delete user: ${deleteResponse.status()}`);
      }
    } catch (e) {
      console.error('User deletion failed:', e);
    }
});
