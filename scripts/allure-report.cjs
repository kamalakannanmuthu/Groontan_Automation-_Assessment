const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');

function runCommand(command) {
  return new Promise((resolve, reject) => {
    const childProcess = exec(command, (error, stdout, stderr) => {
      if (error) {
        console.error(`Error: ${error}`);
        reject(error);
        return;
      }
      resolve(stdout);
    });

    // Stream output in real-time
    childProcess.stdout.pipe(process.stdout);
    childProcess.stderr.pipe(process.stderr);
  });
}

async function generateAllureReport() {
  try {
    // Ensure directories exist
    const dirs = ['allure-results', 'allure-report'];
    dirs.forEach(dir => {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    });

    // Clean previous results
    fs.rmSync('allure-results', { recursive: true, force: true });
    fs.mkdirSync('allure-results');

    // Run tests
    console.log('Running tests with Allure reporting...');
    try {
      await runCommand('npx playwright test qr-extract.spec.cjs');
    } catch (error) {
      console.log('Some tests failed, but continuing with report generation...');
    }

    // Wait for results to be written
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Generate report
    console.log('\nGenerating Allure report...');
    await runCommand('allure generate allure-results --clean');
    
    // Open report
    console.log('\nOpening Allure report...');
    await runCommand('allure open allure-report');
  } catch (error) {
    console.error('Error in Allure reporting:', error);
    process.exit(1);
  }
}

generateAllureReport();