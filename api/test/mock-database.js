/*!
 * This file is part of Monitool.
 *
 * Monitool is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * Monitool is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with Monitool. If not, see <http://www.gnu.org/licenses/>.
 */

import crypto from 'crypto';

// The config module exits the process when these are missing. Import this file before any model.
process.env.MONITOOL_COOKIE_SECRET = process.env.MONITOOL_COOKIE_SECRET || 'test-cookie-secret';
process.env.MONITOOL_AUTH_ADMINISTRATOR = process.env.MONITOOL_AUTH_ADMINISTRATOR || 'test-admin';

const clone = value => JSON.parse(JSON.stringify(value));
const failure = (message, statusCode) => Object.assign(new Error(message), {statusCode});

/**
 * Retrieve a fresh copy of a file of test/data, which is safe to modify.
 */
export const fixture = name => clone(require('./data/' + name + '.json'));

/**
 * Replace the connection to CouchDB by an in-memory one, which holds the given documents.
 * It has the same rules about missing documents and conflicting revisions. Views are not supported.
 *
 * @return {{docs: Object, restore: Function}} Documents by id, and a function to undo the replacement.
 */
export function mockDatabase(initialDocs = []) {
	const database = require('../lib/resource/database').default;
	const original = database.database;
	const docs = {};

	const insert = doc => {
		doc = clone(doc);
		const current = docs[doc._id];
		if (current ? current._rev !== doc._rev : doc._rev)
			throw failure('Document update conflict.', 409);

		const revNumber = current ? parseInt(current._rev) + 1 : 1;
		doc._rev = revNumber + '-' + crypto.randomBytes(16).toString('hex');
		docs[doc._id] = doc;
		return {ok: true, id: doc._id, rev: doc._rev};
	};

	initialDocs.forEach(insert);

	database.database = {
		get: async id => {
			if (!docs[id])
				throw failure('missing', 404);
			return clone(docs[id]);
		},
		insert: async doc => insert(doc),
		bulk: async body => body.docs.map(doc => {
			try { return insert(doc); }
			catch (error) { return {id: doc._id, error: 'conflict', reason: error.message}; }
		}),
		list: async ({startkey, endkey, descending = false, skip = 0, limit = Infinity, include_docs = false}) => {
			const ids = Object.keys(docs).sort();
			if (descending)
				ids.reverse();

			const [low, high] = descending ? [endkey, startkey] : [startkey, endkey];
			return {
				rows: ids
					.filter(id => id >= low && id <= high)
					.slice(skip, skip + limit)
					.map(id => Object.assign({id, key: id}, include_docs ? {doc: clone(docs[id])} : {}))
			};
		}
	};

	return {docs, restore: () => { database.database = original; }};
}
