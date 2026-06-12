const url = 'https://hangout-api.hangoutt.workers.dev';
const secret = 'REDACTED_SECRET_000000000000000000000000000000000000000000000001';
const clerkId = 'user_3Bt1C0dUXAmmHc06LgnBxCmk21D';

async function listRemoteGroups() {
  try {
    console.log(`Querying groups for clerkId ${clerkId} from remote worker...`);
    const res = await fetch(`${url}/groups?clerkId=${clerkId}`, {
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

listRemoteGroups();
