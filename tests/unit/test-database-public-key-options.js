/**
 *
 * Reldens - Database Public Key Options Test
 *
 */

const os = require('os');
const crypto = require('crypto');
const mustache = require('mustache');
const { FileHandler } = require('@reldens/server-utils');
const { KnexModulesLoader } = require('@reldens/storage');
const { TestRunner, assert } = require('@reldens/storage/tests/utils/test-runner');
const { Manager } = require('../../lib/manager');
const { PublicKeyLoginServer } = require('../fixtures/public-key-login-server');
const { InstallerWithoutPackagesInstall } = require('../fixtures/installer-without-packages-install');

class DatabasePublicKeyOptionsTest
{

    constructor()
    {
        this.runner = new TestRunner();
        this.temporaryRoot = FileHandler.joinPaths(os.tmpdir(), 'reldens-cms-public-key-test-'+process.pid);
        this.password = 'login-test-password';
        this.keyPairOptions = {
            modulusLength: 2048,
            publicKeyEncoding: {type: 'spki', format: 'pem'},
            privateKeyEncoding: {type: 'pkcs8', format: 'pem'}
        };
        this.serverKeyPair = crypto.generateKeyPairSync('rsa', this.keyPairOptions);
        this.otherPublicKey = crypto.generateKeyPairSync('rsa', this.keyPairOptions).publicKey;
    }

    async run()
    {
        this.runner.suite('DatabasePublicKeyOptions');
        await this.testEnvironmentVariables();
        await this.testDataServerLogin();
        await this.testInstallerLogin();
        await this.testInstallerEnvironmentFile();
        return this.runner.getResults();
    }

    replaceEnvironment(environmentVariables)
    {
        for(let variableName of Object.keys(process.env)){
            if(variableName.startsWith('RELDENS_')){
                delete process.env[variableName];
            }
        }
        Object.assign(process.env, environmentVariables);
    }

    createManager(environmentVariables)
    {
        let previousEnvironment = Object.assign({}, process.env);
        this.replaceEnvironment(environmentVariables);
        let manager = new Manager({projectRoot: this.temporaryRoot, knexModules: KnexModulesLoader.load()});
        this.replaceEnvironment(previousEnvironment);
        return manager;
    }

    async testEnvironmentVariables()
    {
        this.runner.group('environment variables');
        await this.runner.test('should keep both options off by default', async () => {
            let manager = this.createManager({});
            assert.strictEqual(manager.config.database.allowPublicKeyRetrieval, false);
            assert.strictEqual(manager.config.database.serverPublicKey, '');
            assert.strictEqual(manager.installer.allowPublicKeyRetrieval, false);
            assert.strictEqual(manager.installer.serverPublicKey, '');
        });
        await this.runner.test('should set both options in the database config and in the installer', async () => {
            let manager = this.createManager({
                RELDENS_DB_ALLOW_PUBLIC_KEY_RETRIEVAL: '1',
                RELDENS_DB_SERVER_PUBLIC_KEY: this.otherPublicKey
            });
            assert.strictEqual(manager.config.database.allowPublicKeyRetrieval, true);
            assert.strictEqual(manager.config.database.serverPublicKey, this.otherPublicKey);
            assert.strictEqual(manager.installer.allowPublicKeyRetrieval, true);
            assert.strictEqual(manager.installer.serverPublicKey, this.otherPublicKey);
        });
        await this.runner.test('should not allow the public key retrieval with a value other than 1', async () => {
            for(let value of ['', '0', '2', '-1', 'true', 'invalid']){
                let manager = this.createManager({RELDENS_DB_ALLOW_PUBLIC_KEY_RETRIEVAL: value});
                assert.strictEqual(manager.config.database.allowPublicKeyRetrieval, false);
            }
        });
    }

    async loginDataServer(publicKeyVariables)
    {
        let loginServer = new PublicKeyLoginServer(this.password, this.serverKeyPair);
        let port = await loginServer.start();
        let manager = this.createManager(Object.assign(
            {
                RELDENS_DB_CLIENT: 'mysql2',
                RELDENS_DB_HOST: loginServer.host,
                RELDENS_DB_PORT: port,
                RELDENS_DB_NAME: 'login_test',
                RELDENS_DB_USER: 'login_test_user',
                RELDENS_DB_PASSWORD: this.password,
                RELDENS_STORAGE_DRIVER: 'knex'
            },
            publicKeyVariables
        ));
        let connected = await manager.servicesInitializer.initializeDataServer();
        await manager.dataServer.disconnect();
        await loginServer.stop();
        return {connected, keyRequests: loginServer.keyRequests, receivedPasswords: loginServer.receivedPasswords};
    }

    async testDataServerLogin()
    {
        this.runner.group('data server login without TLS');
        await this.runner.test('should not request the public key or send the password by default', async () => {
            assert.deepStrictEqual(
                await this.loginDataServer({}),
                {connected: false, keyRequests: 0, receivedPasswords: []}
            );
        });
        await this.runner.test('should login with the public key retrieval allowed', async () => {
            assert.deepStrictEqual(
                await this.loginDataServer({RELDENS_DB_ALLOW_PUBLIC_KEY_RETRIEVAL: '1'}),
                {connected: true, keyRequests: 1, receivedPasswords: [this.password]}
            );
        });
        await this.runner.test('should login with the server public key without requesting it', async () => {
            assert.deepStrictEqual(
                await this.loginDataServer({RELDENS_DB_SERVER_PUBLIC_KEY: this.serverKeyPair.publicKey}),
                {connected: true, keyRequests: 0, receivedPasswords: [this.password]}
            );
        });
        await this.runner.test('should not let a server with another key read the password', async () => {
            assert.deepStrictEqual(
                await this.loginDataServer({RELDENS_DB_SERVER_PUBLIC_KEY: this.otherPublicKey}),
                {connected: false, keyRequests: 0, receivedPasswords: [false]}
            );
        });
    }

    async loginInstaller(publicKeyOptions)
    {
        let loginServer = new PublicKeyLoginServer(this.password, this.serverKeyPair);
        let port = await loginServer.start();
        let installer = new InstallerWithoutPackagesInstall(
            Object.assign({projectRoot: process.cwd()}, publicKeyOptions)
        );
        installer.migrationsPath = FileHandler.joinPaths(this.temporaryRoot, 'missing-migrations');
        let redirectUrl = await installer.executeInstallProcess(
            {
                session: {},
                body: {
                    'db-storage-driver': 'knex',
                    'db-client': 'mysql2',
                    'db-host': loginServer.host,
                    'db-port': port,
                    'db-name': 'login_test',
                    'db-username': 'login_test_user',
                    'db-password': this.password,
                    'install-cms-tables': 'on'
                }
            },
            {redirect: (url) => url}
        );
        await loginServer.stop();
        assert.deepStrictEqual(installer.checkedPackages, ['@reldens/cms']);
        return {
            connectionFailed: redirectUrl.includes('connection-failed'),
            migrationsReached: redirectUrl.includes('sql-file-not-found'),
            keyRequests: loginServer.keyRequests,
            receivedPasswords: loginServer.receivedPasswords
        };
    }

    async testInstallerLogin()
    {
        this.runner.group('installer login without TLS');
        await this.runner.test('should not request the public key or send the password by default', async () => {
            assert.deepStrictEqual(
                await this.loginInstaller({}),
                {connectionFailed: true, migrationsReached: false, keyRequests: 0, receivedPasswords: []}
            );
        });
        await this.runner.test('should login with the public key retrieval allowed', async () => {
            assert.deepStrictEqual(
                await this.loginInstaller({allowPublicKeyRetrieval: true}),
                {connectionFailed: false, migrationsReached: true, keyRequests: 1, receivedPasswords: [this.password]}
            );
        });
        await this.runner.test('should login with the server public key without requesting it', async () => {
            assert.deepStrictEqual(
                await this.loginInstaller({serverPublicKey: this.serverKeyPair.publicKey}),
                {connectionFailed: false, migrationsReached: true, keyRequests: 0, receivedPasswords: [this.password]}
            );
        });
    }

    async loadInstalledDatabaseConfig(publicKeyOptions)
    {
        FileHandler.createFolder(this.temporaryRoot);
        let installer = new InstallerWithoutPackagesInstall(
            Object.assign({projectRoot: this.temporaryRoot, renderEngine: mustache}, publicKeyOptions)
        );
        await installer.createEnvFile(installer.mapVariablesForTemplate(installer.mapVariablesForConfig({})));
        let manager = this.createManager({});
        FileHandler.remove(this.temporaryRoot);
        return manager.config.database;
    }

    async testInstallerEnvironmentFile()
    {
        this.runner.group('environment file created by the installer');
        await this.runner.test('should keep both options off by default', async () => {
            let databaseConfig = await this.loadInstalledDatabaseConfig({});
            assert.strictEqual(databaseConfig.name, 'reldens_cms');
            assert.strictEqual(databaseConfig.allowPublicKeyRetrieval, false);
            assert.strictEqual(databaseConfig.serverPublicKey, '');
        });
        await this.runner.test('should keep the options used for the installation', async () => {
            let databaseConfig = await this.loadInstalledDatabaseConfig({
                allowPublicKeyRetrieval: true,
                serverPublicKey: this.otherPublicKey
            });
            assert.strictEqual(databaseConfig.allowPublicKeyRetrieval, true);
            assert.strictEqual(databaseConfig.serverPublicKey, this.otherPublicKey);
        });
    }

}

module.exports.DatabasePublicKeyOptionsTest = DatabasePublicKeyOptionsTest;
