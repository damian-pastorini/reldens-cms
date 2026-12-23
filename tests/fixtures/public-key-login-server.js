/**
 *
 * Reldens - Public Key Login Server
 *
 */

const net = require('net');
const crypto = require('crypto');
const { once } = require('events');
const { Logger } = require('@reldens/utils');

class PublicKeyLoginServer
{

    constructor(password, keyPair)
    {
        this.password = password;
        this.keyPair = keyPair;
        this.host = '127.0.0.1';
        this.scramble = Buffer.from('reldens-cms-scramble');
        this.keyRequests = 0;
        this.receivedPasswords = [];
        this.sockets = [];
        this.server = net.createServer(this.attendClient.bind(this));
        this.packetHandlers = {
            token: this.requestFullAuthentication.bind(this),
            password: this.authenticate.bind(this),
            command: this.executeCommand.bind(this)
        };
    }

    async start()
    {
        this.server.listen(0, this.host);
        await once(this.server, 'listening');
        return this.server.address().port;
    }

    async stop()
    {
        this.server.close();
        for(let socket of this.sockets){
            socket.destroy();
        }
        return await once(this.server, 'close');
    }

    attendClient(socket)
    {
        let client = {socket, expectedPacket: 'token', pendingData: Buffer.alloc(0)};
        this.sockets.push(socket);
        socket.on('error', () => socket.destroy());
        socket.on('data', (data) => this.readPacket(client, data));
        this.sendPacket(client, 0, this.greeting());
    }

    readPacket(client, data)
    {
        client.pendingData = Buffer.concat([client.pendingData, data]);
        if(4 > client.pendingData.length || 4 + client.pendingData.readUIntLE(0, 3) > client.pendingData.length){
            return;
        }
        let packet = client.pendingData;
        client.pendingData = Buffer.alloc(0);
        this.packetHandlers[client.expectedPacket](client, packet.readUInt8(3) + 1, packet.subarray(4));
    }

    sendPacket(client, sequenceId, payload)
    {
        let header = Buffer.alloc(4);
        header.writeUIntLE(payload.length, 0, 3);
        header.writeUInt8(sequenceId, 3);
        client.socket.write(Buffer.concat([header, payload]));
    }

    greeting()
    {
        let capabilities = Buffer.alloc(4);
        capabilities.writeUInt32LE(0x0008A209);
        return Buffer.concat([
            Buffer.from([10]),
            Buffer.from('8.4.0\0'),
            Buffer.from([1, 0, 0, 0]),
            this.scramble.subarray(0, 8),
            Buffer.from([0]),
            capabilities.subarray(0, 2),
            Buffer.from([45, 2, 0]),
            capabilities.subarray(2, 4),
            Buffer.from([21]),
            Buffer.alloc(10),
            this.scramble.subarray(8),
            Buffer.from('\0caching_sha2_password\0')
        ]);
    }

    requestFullAuthentication(client, sequenceId)
    {
        client.expectedPacket = 'password';
        this.sendPacket(client, sequenceId, Buffer.from([1, 4]));
    }

    authenticate(client, sequenceId, payload)
    {
        if(1 === payload.length && 2 === payload.readUInt8(0)){
            this.keyRequests++;
            this.sendPacket(client, sequenceId, Buffer.concat([Buffer.from([1]), Buffer.from(this.keyPair.publicKey)]));
            return;
        }
        let receivedPassword = this.decryptPassword(payload);
        this.receivedPasswords.push(receivedPassword);
        if(this.password !== receivedPassword){
            this.sendPacket(client, sequenceId, this.accessDeniedError());
            return;
        }
        client.expectedPacket = 'command';
        this.sendPacket(client, sequenceId, Buffer.from([0, 0, 0, 2, 0, 0, 0]));
    }

    decryptPassword(encryptedPassword)
    {
        try {
            return crypto.privateDecrypt(
                {
                    key: this.keyPair.privateKey,
                    oaepHash: 'sha1',
                    padding: crypto.constants.RSA_PKCS1_OAEP_PADDING
                },
                encryptedPassword
            ).map(
                (value, index) => value ^ this.scramble[index % this.scramble.length]
            ).toString('utf8').replace(/\0$/, '');
        } catch(error) {
            Logger.debug('Password encrypted with another public key: '+error.message);
            return false;
        }
    }

    accessDeniedError()
    {
        let header = Buffer.alloc(3);
        header.writeUInt8(0xff, 0);
        header.writeUInt16LE(1045, 1);
        return Buffer.concat([header, Buffer.from('#28000Access denied')]);
    }

    executeCommand(client, sequenceId, payload)
    {
        if(1 === payload.readUInt8(0)){
            client.socket.end();
            return;
        }
        let endOfData = Buffer.from([0xfe, 0, 0, 2, 0]);
        let columnDefinition = Buffer.concat([
            Buffer.from('\x03def\0\0\0\x0bcurrentTime\0'),
            Buffer.from([12, 63, 0, 20, 0, 0, 0, 8, 0, 0, 0, 0, 0])
        ]);
        let resultPayloads = [Buffer.from([1]), columnDefinition, endOfData, Buffer.from([1, 49]), endOfData];
        for(let resultPayload of resultPayloads){
            this.sendPacket(client, sequenceId, resultPayload);
            sequenceId++;
        }
    }

}

module.exports.PublicKeyLoginServer = PublicKeyLoginServer;
