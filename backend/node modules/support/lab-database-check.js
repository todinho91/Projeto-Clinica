const { loadDatabaseConfig } = require('../scripts/db/config');
async function checkLabDatabase(pool, env = process.env) {
    const config = loadDatabaseConfig(env);
    if (config.host !== '127.0.0.1' || !/^vitalis_consultorios_56r_[a-z0-9_]+_test$/.test(config.database)
        || env.VITALIS_LAB_EXPECT_DATABASE !== config.database
        || Number(env.VITALIS_LAB_EXPECT_PORT) !== config.port || env.HOST !== '127.0.0.1')
        throw new Error('LAB_CONFIGURATION_REJECTED');
    const [[row]] = await pool.query('SELECT DATABASE() AS db, VERSION() AS version, @@port AS port');
    if (row.db !== config.database || !/^8\./.test(row.version) || Number(row.port) !== config.port)
        throw new Error('LAB_DATABASE_MISMATCH');
    return { database:row.db, version:row.version, port:Number(row.port) };
}
module.exports = { checkLabDatabase };
