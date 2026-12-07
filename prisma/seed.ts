import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { seedBaselineDemoData } from '../server/seedData.ts';

const prisma = new PrismaClient();

async function main() {
  await seedBaselineDemoData(prisma);
  const [stores, vehicles, parts, cases, perms] = await Promise.all([
    prisma.store.count(),
    prisma.vehicle.count(),
    prisma.partInventory.count(),
    prisma.recoveryCase.count(),
    prisma.rolePermission.count(),
  ]);
  console.log(
    `VECTRA PostgreSQL seed verified (synthetic demo rows): ${stores} stores, ${vehicles} vehicles, ${parts} parts, ${cases} recovery cases, ${perms} role permissions.`
  );
}

main()
  .catch((err) => {
    console.error('VECTRA PostgreSQL seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
