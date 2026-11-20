// Ajutor pentru migrări: rulează instrucțiunile SQL una câte una (driverul sqlite3 execută doar
// prima instrucțiune dintr-un șir), toate în aceeași tranzacție, ca o migrare eșuată să nu lase
// tabele create pe jumătate.
export async function runStatements({ context: queryInterface }, statements) {
  const { sequelize } = queryInterface;
  await sequelize.transaction(async (transaction) => {
    for (const sql of statements) await sequelize.query(sql, { transaction });
  });
}
