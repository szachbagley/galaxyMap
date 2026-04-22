import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, BatchWriteCommand } from '@aws-sdk/lib-dynamodb';

const SOURCE_URL =
  process.env.SOURCE_URL || 'https://galaxy-map-52-206-81-107.nip.io/api/systems';
const TABLE = process.env.TABLE_NAME || 'GalaxyMapSystems';
const REGION = process.env.AWS_REGION || 'us-east-1';

const client = new DynamoDBClient({ region: REGION });
const ddb = DynamoDBDocumentClient.from(client);

async function main() {
  console.log(`Fetching systems from ${SOURCE_URL}...`);
  const res = await fetch(SOURCE_URL);
  if (!res.ok) throw new Error(`Fetch failed: ${res.status}`);
  const systems = await res.json();
  console.log(`Fetched ${systems.length} systems`);

  const items = systems.map((s) => {
    const item = {
      id: String(s.id),
      name: s.name,
      grid_col: s.grid_col,
      grid_row: s.grid_row,
      gridCoord: `${s.grid_col}-${s.grid_row}`,
      is_user_added: s.is_user_added ? 1 : 0,
      created_at: s.created_at,
      updated_at: s.updated_at,
    };
    if (s.sector) item.sector = s.sector;
    if (s.region) item.region = s.region;
    if (s.description) item.description = s.description;
    return item;
  });

  const BATCH_SIZE = 25;
  let written = 0;

  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const batch = items.slice(i, i + BATCH_SIZE);
    let unprocessed = {
      RequestItems: {
        [TABLE]: batch.map((item) => ({ PutRequest: { Item: item } })),
      },
    };

    do {
      const result = await ddb.send(new BatchWriteCommand(unprocessed));
      const leftover = result.UnprocessedItems?.[TABLE];
      if (leftover && leftover.length > 0) {
        unprocessed = { RequestItems: { [TABLE]: leftover } };
        await new Promise((r) => setTimeout(r, 200));
      } else {
        unprocessed = null;
      }
    } while (unprocessed);

    written += batch.length;
    if (written % 500 === 0 || written === items.length) {
      process.stdout.write(`  ${written} / ${items.length} written\n`);
    }
  }

  console.log('Seeding complete.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
