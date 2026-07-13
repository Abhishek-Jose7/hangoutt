const HANGOUT_API_URL = 'https://hangout-api.hangoutt.workers.dev';
const HANGOUT_API_SECRET = 'REDACTED_SECRET_000000000000000000000000000000000000000000000001';
const groupId = '29642864-cef4-41d7-be36-af7f9dab3a48';

async function main() {
  console.log('Fetching plans...');
  const res = await fetch(`${HANGOUT_API_URL}/groups/${groupId}/plans`, {
    headers: {
      'Authorization': `Bearer ${HANGOUT_API_SECRET}`,
      'Content-Type': 'application/json'
    }
  });
  const payload = await res.json();
  console.log('Plans Payload:', JSON.stringify(payload.data, null, 2));
}

main();
