import { MongoClient } from 'mongodb'

export async function openStore(uri) {
  if (!uri) return createMemoryStore()

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 })
  await client.connect()
  const database = client.db(process.env.MONGODB_DATABASE || process.env.MONGODB_DB || 'keban')
  await database.command({ ping: 1 })
  await database.collection('users').createIndex({ usernameKey: 1 }, { unique: true })
  await database.collection('users').createIndex({ role: 1 }, { unique: true, partialFilterExpression: { role: 'admin' } })
  await database.collection('sessions').createIndex({ tokenHash: 1 }, { unique: true })
  await database.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
  await database.collection('courses').createIndex({ ownerId: 1, signature: 1 }, { unique: true })

  return {
    mode: 'mongodb',
    find: (name, filter) => database.collection(name).find(filter, { projection: { _id: 0 } }).toArray(),
    findOne: (name, filter) => database.collection(name).findOne(filter, { projection: { _id: 0 } }),
    async insert(name, item) {
      await database.collection(name).insertOne({ ...item })
      return item
    },
    update: (name, filter, fields) => database.collection(name).findOneAndUpdate(filter, { $set: fields }, {
      returnDocument: 'after', projection: { _id: 0 },
    }),
    remove: (name, filter) => database.collection(name).findOneAndDelete(filter, { projection: { _id: 0 } }),
  }
}

function createMemoryStore() {
  const collections = new Map()
  function collection(name) {
    if (!collections.has(name)) collections.set(name, [])
    return collections.get(name)
  }

  const matches = (item, filter) => Object.entries(filter).every(([key, value]) => item[key] === value)

  return {
    mode: 'demo',
    async find(name, filter) {
      return collection(name).filter(item => matches(item, filter))
    },
    async findOne(name, filter) {
      return collection(name).find(item => matches(item, filter)) || null
    },
    async insert(name, item) {
      if (name === 'users' && collection(name).some(user => user.usernameKey === item.usernameKey)) {
        const error = new Error('用户名已存在')
        error.code = 11000
        throw error
      }
      if (name === 'courses' && collection(name).some(course => course.ownerId === item.ownerId && course.signature === item.signature)) {
        const error = new Error('课程已存在')
        error.code = 11000
        throw error
      }
      collection(name).push(item)
      return item
    },
    async update(name, filter, fields) {
      const item = collection(name).find(record => matches(record, filter))
      return item ? Object.assign(item, fields) : null
    },
    async remove(name, filter) {
      const records = collection(name)
      const index = records.findIndex(item => matches(item, filter))
      return index < 0 ? null : records.splice(index, 1)[0]
    },
  }
}
