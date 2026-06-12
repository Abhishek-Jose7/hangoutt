const url = 'https://hangout-api.hangoutt.workers.dev';
const secret = 'REDACTED_SECRET_000000000000000000000000000000000000000000000001';
const groupId = 'd4be5452-b0f3-4b68-920a-81200628477b';
const clerkId = 'user_3Bt1C0dUXAmmHc06LgnBxCmk21D';

async function getRemoteGroupDetails() {
  try {
    console.log(`Querying details for group ${groupId} from remote worker...`);
    const res = await fetch(`${url}/groups/${groupId}?clerkId=${clerkId}`, {
      headers: {
        'Authorization': `Bearer ${secret}`
      }
    });
    console.log('Response status:', res.status);
    const data = await res.json();
    console.log('Response body:', JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('Error:', err);
  }
}

getRemoteGroupDetails();
