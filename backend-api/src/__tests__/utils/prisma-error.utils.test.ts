import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { createPrismaClient } from '../../utils/prisma.client';
import { foreignKeyName, postgresErrorCode, uniqueConstraintFields } from '../../utils/prisma-error.utils';

const prisma = createPrismaClient();

/** The error a query is refused with. */
async function errorOf(query: Promise<unknown>): Promise<Prisma.PrismaClientKnownRequestError> {
    const error = await query.then(
        () => undefined,
        (e) => e
    );
    expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    return error;
}

/** These read what the database driver reports, which Prisma does not document, so they use real errors. */
describe('Prisma error utilities', () => {
    afterAll(() => prisma.$disconnect());

    it('names the field that must be unique', async () => {
        const { name } = await prisma.activityCategory.findFirstOrThrow();
        const error = await errorOf(prisma.activityCategory.create({ data: { name } }));
        expect([error.code, uniqueConstraintFields(error), postgresErrorCode(error)]).toEqual(['P2002', ['name'], '23505']);
    });

    it('names all fields that must be unique together', async () => {
        const participant = await prisma.participant.create({ data: { name: 'Prisma error test' } });
        const population = await prisma.population.create({ data: { name: `Prisma error test ${randomUUID()}` } });
        try {
            const data = { participantId: participant.id, populationId: population.id };
            await prisma.participantPopulation.create({ data });
            const error = await errorOf(prisma.participantPopulation.create({ data }));
            expect(uniqueConstraintFields(error)).toEqual(['participantId', 'populationId']);
        } finally {
            await prisma.participantPopulation.deleteMany({ where: { participantId: participant.id } });
            await prisma.participant.delete({ where: { id: participant.id } });
            await prisma.population.delete({ where: { id: population.id } });
        }
    });

    it('names the foreign key', async () => {
        const error = await errorOf(
            prisma.activityType.create({ data: { name: `Prisma error test ${randomUUID()}`, activityCategoryId: randomUUID() } })
        );
        expect([error.code, foreignKeyName(error)]).toEqual(['P2003', 'activity_types_activityCategoryId_fkey (index)']);
    });

    it("gives PostgreSQL's code for raw queries", async () => {
        const error = await errorOf(prisma.$executeRaw`INSERT INTO roles (id, name, "updatedAt") SELECT id, name, now() FROM roles`);
        expect([error.code, postgresErrorCode(error)]).toEqual(['P2010', '23505']);
    });

    it('has nothing to say about other errors', () => {
        const error = new Prisma.PrismaClientKnownRequestError('Record not found', { code: 'P2025', clientVersion: '7' });
        expect([postgresErrorCode(error), uniqueConstraintFields(error), foreignKeyName(error)]).toEqual([undefined, undefined, undefined]);
    });
});
