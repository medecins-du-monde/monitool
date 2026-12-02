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

import assert from 'assert';
import {fixture, mockDatabase} from '../../mock-database';
import Project from '../../../lib/resource/model/project';

const PROJECT_ID = fixture('project')._id,
	INPUT_ID = fixture('input')._id,
	THEME_ID = fixture('theme')._id,
	UNKNOWN_UUID = '995eb975-6916-41cd-ba0a-018b866cc68b';

describe('Project', () => {
	let db;

	beforeEach(() => { db = mockDatabase([fixture('project'), fixture('input'), fixture('theme')]); });
	afterEach(() => { db.restore(); });

	const load = () => Project.storeInstance.get(PROJECT_ID);
	const revisionIds = () => Object.keys(db.docs).filter(id => id.startsWith('rev:'));

	describe('load', () => {

		it('loads projects', async () => {
			const project = await load();
			assert(project instanceof Project);
			assert.strictEqual(project.name, 'testProject');
		});

		it('fails when the project does not exist', async () => {
			await assert.rejects(Project.storeInstance.get('project:' + UNKNOWN_UUID), /missing/);
		});

		it('fails when the id belongs to something else', async () => {
			await assert.rejects(Project.storeInstance.get(INPUT_ID), /invalid_data/);
		});

		it('lists projects, and nothing else', async () => {
			const projects = await Project.storeInstance.list();
			assert.deepStrictEqual(projects.map(p => p._id), [PROJECT_ID]);
		});
	});

	describe('constructor', () => {
		const refuses = changes =>
			assert.throws(() => new Project(Object.assign(fixture('project'), changes)), /invalid_data/);

		it('refuses groups of unknown sites', () => {
			refuses({groups: [{id: UNKNOWN_UUID, name: 'group', members: [UNKNOWN_UUID]}]});
		});

		it('refuses users with access to unknown sites and data sources', () => {
			const user = {type: 'internal', id: 'user:someone', role: 'input', entities: [], dataSources: []};
			new Project(Object.assign(fixture('project'), {users: [user]}));
			refuses({users: [Object.assign({}, user, {entities: [UNKNOWN_UUID]})]});
			refuses({users: [Object.assign({}, user, {dataSources: [UNKNOWN_UUID]})]});
		});
	});

	describe('getRole', () => {

		it('depends on the account and on the users of the project', async () => {
			const project = await load();
			project.users.push({type: 'internal', id: 'user:owner', role: 'owner'});

			assert.strictEqual(project.getRole({type: 'user', _id: 'user:admin', role: 'admin'}), 'owner');
			assert.strictEqual(project.getRole({type: 'user', _id: 'user:owner', role: 'common'}), 'owner');
			assert.strictEqual(project.getRole({type: 'user', _id: 'user:other', role: 'common'}), 'readonly');
			assert.strictEqual(project.getRole({type: 'partner', projectId: PROJECT_ID, role: 'input'}), 'input');
			assert.strictEqual(project.getRole({type: 'partner', projectId: 'project:' + UNKNOWN_UUID, role: 'owner'}), 'none');
		});
	});

	describe('destroy', () => {

		it('is not allowed', async () => {
			const project = await load();
			await assert.rejects(project.destroy(), /can't be deleted/);
			assert(db.docs[PROJECT_ID]);
		});
	});

	describe('save', () => {

		it('accepts existing themes', async () => {
			const project = await load();
			project.themes.push(THEME_ID);
			await project.save();
			assert.deepStrictEqual(db.docs[PROJECT_ID].themes, [THEME_ID]);
		});

		it('refuses unknown themes and indicators', async () => {
			let project = await load();
			project.themes.push('theme:' + UNKNOWN_UUID);
			await assert.rejects(project.save(), /invalid_reference/);

			project = await load();
			project.crossCutting['indicator:' + UNKNOWN_UUID] = {baseline: null, target: null, colorize: true, computation: null};
			await assert.rejects(project.save(), /invalid_reference/);

			assert.deepStrictEqual(revisionIds(), []);
			assert.strictEqual(db.docs[PROJECT_ID]._rev, project._rev);
		});

		it('keeps the previous version in the history', async () => {
			const project = await load();
			project.name = 'renamed';
			await project.save(false, {type: 'user', _id: 'user:someone'});

			const [id] = revisionIds();
			assert(/^rev:project:[0-9a-f-]{36}:\d{16}$/.test(id));
			assert.strictEqual(db.docs[id].type, 'rev:project');
			assert.strictEqual(db.docs[id].name, 'testProject');
			assert.strictEqual(db.docs[id].modifiedBy, 'user:someone');
			assert.strictEqual(db.docs[PROJECT_ID].name, 'renamed');

			const [change] = await Project.storeInstance.listRevisions(PROJECT_ID, 0, 10);
			assert.strictEqual(change.user, 'user:someone');
			assert.deepStrictEqual(change.forwards, [{op: 'replace', path: '/name', value: 'renamed'}]);
			assert.deepStrictEqual(change.backwards, [{op: 'replace', path: '/name', value: 'testProject'}]);
		});

		it('refuses to overwrite a newer version', async () => {
			const [first, second] = [await load(), await load()];
			first.name = 'first';
			await first.save();

			second.name = 'second';
			await assert.rejects(second.save(), /Document update conflict/);
			assert.strictEqual(db.docs[PROJECT_ID].name, 'first');
			assert.strictEqual(revisionIds().length, 1);
		});

		// Inputs are filtered and reshaped when reading them: changing a project never loses data.
		const changes = {
			'a data source is renamed': project => { project.forms[0].name = 'renamed'; },
			'a variable is removed': project => { project.forms[0].elements.splice(0, 1); },
			'a data source is removed': project => { project.forms.splice(0, 1); },
			'a site is removed': project => { project.entities = []; project.forms[0].entities = []; }
		};

		Object.keys(changes).forEach(name => {
			it('does not touch inputs when ' + name, async () => {
				const input = JSON.stringify(db.docs[INPUT_ID]);
				const project = await load();
				changes[name](project);
				await project.save();
				assert.strictEqual(JSON.stringify(db.docs[INPUT_ID]), input);
			});
		});
	});
});
