import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  DeleteCommand,
  ScanCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { randomInt } from 'crypto';

const TABLE = process.env.TABLE_NAME || 'GalaxyMapSystems';
const REGION = process.env.AWS_REGION || 'us-east-1';

const client = new DynamoDBClient({ region: REGION });
const ddb = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

const COLS = ['C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

// ── Response helpers ─────────────────────────────────────────────────────────

function res(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', ...CORS },
    body: JSON.stringify(body),
  };
}

// Strip gridCoord (internal GSI key) and normalize types to match Express API shape
function toApi(item) {
  return {
    id: parseInt(item.id, 10),
    name: item.name,
    sector: item.sector ?? null,
    region: item.region ?? null,
    grid_col: item.grid_col,
    grid_row: item.grid_row,
    description: item.description ?? null,
    is_user_added: item.is_user_added ? 1 : 0,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
}

// ── Validation ───────────────────────────────────────────────────────────────

function validate(body) {
  const errors = [];
  if (!body.name || !String(body.name).trim()) errors.push('name is required');
  const col = (body.grid_col || '').toString().toUpperCase();
  if (!COLS.includes(col)) errors.push('grid_col must be a letter between C and V');
  const row = Number(body.grid_row);
  if (!Number.isInteger(row) || row < 1 || row > 21)
    errors.push('grid_row must be an integer between 1 and 21');
  return errors;
}

// ── DynamoDB helpers ─────────────────────────────────────────────────────────

async function getItem(id) {
  const result = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: { id: String(id) } })
  );
  return result.Item ?? null;
}

// ── Route handlers ───────────────────────────────────────────────────────────

async function getAllSystems() {
  const items = [];
  let lastKey;
  do {
    const params = { TableName: TABLE };
    if (lastKey) params.ExclusiveStartKey = lastKey;
    const result = await ddb.send(new ScanCommand(params));
    items.push(...result.Items);
    lastKey = result.LastEvaluatedKey;
  } while (lastKey);
  items.sort((a, b) => a.name.localeCompare(b.name));
  return res(200, items.map(toApi));
}

async function getSystemsByGrid(col, row) {
  const gridCoord = `${col.toUpperCase()}-${row}`;
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: 'GridCoordIndex',
      KeyConditionExpression: 'gridCoord = :gc',
      ExpressionAttributeValues: { ':gc': gridCoord },
    })
  );
  return res(200, result.Items.map(toApi));
}

async function getSystemById(id) {
  const item = await getItem(id);
  if (!item) return res(404, { error: 'System not found' });
  return res(200, toApi(item));
}

async function getNearby(id) {
  const system = await getItem(id);
  if (!system) return res(404, { error: 'System not found' });

  const colIdx = COLS.indexOf(system.grid_col);
  const row = system.grid_row;

  const coords = [];
  for (let dc = -1; dc <= 1; dc++) {
    for (let dr = -1; dr <= 1; dr++) {
      const ci = colIdx + dc;
      const r = row + dr;
      if (ci >= 0 && ci < COLS.length && r >= 1 && r <= 21) {
        coords.push(`${COLS[ci]}-${r}`);
      }
    }
  }

  const results = await Promise.all(
    coords.map((gc) =>
      ddb.send(
        new QueryCommand({
          TableName: TABLE,
          IndexName: 'GridCoordIndex',
          KeyConditionExpression: 'gridCoord = :gc',
          ExpressionAttributeValues: { ':gc': gc },
        })
      )
    )
  );

  const items = results.flatMap((r) => r.Items);
  items.sort((a, b) => {
    if (a.grid_col !== b.grid_col) return a.grid_col.localeCompare(b.grid_col);
    if (a.grid_row !== b.grid_row) return a.grid_row - b.grid_row;
    return a.name.localeCompare(b.name);
  });

  return res(200, items.map(toApi));
}

async function createSystem(body) {
  const errors = validate(body);
  if (errors.length) return res(400, { errors });

  const now = new Date().toISOString();
  const col = body.grid_col.toString().toUpperCase();
  const row = Number(body.grid_row);
  // Use a large random integer so parseInt(id) round-trips correctly in toApi
  const id = String(1_000_000_000 + randomInt(999_000_000));

  const item = {
    id,
    name: String(body.name).trim(),
    grid_col: col,
    grid_row: row,
    gridCoord: `${col}-${row}`,
    is_user_added: 1,
    created_at: now,
    updated_at: now,
  };
  if (body.sector) item.sector = String(body.sector);
  if (body.region) item.region = String(body.region);
  if (body.description) item.description = String(body.description);

  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return res(201, toApi(item));
}

async function updateSystem(id, body) {
  const existing = await getItem(id);
  if (!existing) return res(404, { error: 'System not found' });
  if (!existing.is_user_added) return res(403, { error: 'Cannot edit canon systems' });

  const errors = validate(body);
  if (errors.length) return res(400, { errors });

  const col = body.grid_col.toString().toUpperCase();
  const row = Number(body.grid_row);
  const now = new Date().toISOString();

  const item = {
    id: String(id),
    name: String(body.name).trim(),
    grid_col: col,
    grid_row: row,
    gridCoord: `${col}-${row}`,
    is_user_added: 1,
    created_at: existing.created_at,
    updated_at: now,
  };
  if (body.sector) item.sector = String(body.sector);
  if (body.region) item.region = String(body.region);
  if (body.description) item.description = String(body.description);

  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return res(200, toApi(item));
}

async function deleteSystem(id) {
  const existing = await getItem(id);
  if (!existing) return res(404, { error: 'System not found' });
  if (!existing.is_user_added) return res(403, { error: 'Cannot delete canon systems' });

  await ddb.send(new DeleteCommand({ TableName: TABLE, Key: { id: String(id) } }));
  return res(204, null);
}

// ── Main handler ─────────────────────────────────────────────────────────────

export async function handler(event) {
  // Handle CORS preflight
  if (event.requestContext?.http?.method === 'OPTIONS') {
    return { statusCode: 200, headers: CORS, body: '' };
  }

  const routeKey = event.routeKey;
  const params = event.pathParameters || {};
  let body = {};
  if (event.body) {
    try { body = JSON.parse(event.body); } catch { return res(400, { error: 'Invalid JSON' }); }
  }

  try {
    switch (routeKey) {
      case 'GET /api/systems':
        return getAllSystems();
      case 'GET /api/systems/grid/{col}/{row}':
        return getSystemsByGrid(params.col, params.row);
      case 'GET /api/systems/{id}/nearby':
        return getNearby(params.id);
      case 'GET /api/systems/{id}':
        return getSystemById(params.id);
      case 'POST /api/systems':
        return createSystem(body);
      case 'PUT /api/systems/{id}':
        return updateSystem(params.id, body);
      case 'DELETE /api/systems/{id}':
        return deleteSystem(params.id);
      default:
        return res(404, { error: 'Not found' });
    }
  } catch (err) {
    console.error('Unhandled error:', err);
    return res(500, { error: 'Internal server error' });
  }
}
