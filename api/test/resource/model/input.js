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
import Input from '../../../lib/resource/model/input';

const VARIABLE = 'c0cdae8e-4ebb-41e3-a68e-d8247d3ca7ce';	// 2 x 3 x 2 partition elements
const SIMPLE_VARIABLE = 'a83cda13-fbc7-477d-b158-33077a243c81';	// no partitions
const NEW_VARIABLE = '03ca15e3-6dab-438a-bbb0-40a673df547e';

const newElement = () => ({id: '717a2728-c82c-426a-9198-88bd54821f0d', name: 'newElement'});
const newPartition = () => ({
	id: 'b0c9849f-c1ae-437d-ba93-2d52879455a1', name: 'whatever', groups: [], aggregation: 'sum',
	elements: [
		{id: '7fa4cf21-a350-4a85-a095-941392201a9e', name: 'whatever'},
		{id: '0391baaa-4e2e-4d3f-a85d-4bf03b6f26a4', name: 'whatever2'}
	]
});
const newVariable = partitions => ({
	id: NEW_VARIABLE, name: 'newVariable', timeAgg: 'sum', geoAgg: 'sum', distribution: 0, partitions
});

describe('Input', () => {

	describe('constructor', () => {

		it('accepts valid inputs', () => {
			new Input(fixture('input'));
		});

		it('refuses ids that do not match the content', () => {
			assert.throws(() => new Input(Object.assign(fixture('input'), {period: '2010-03'})), /invalid_id/);
		});

		it('refuses invalid data', () => {
			assert.throws(() => new Input(Object.assign(fixture('input'), {values: {[VARIABLE]: ['1']}})), /invalid_data/);
		});
	});

	// Inputs are stored with the structure they were entered with, and reshaped when reading them.
	describe('update', () => {

		// Change the variables of the data source, and return the values of the updated input.
		const update = (changeVariables, changeInput = () => {}) => {
			const project = fixture('project'), data = fixture('input');
			changeVariables(project.forms[0].elements);
			changeInput(data.values);

			const input = new Input(data);
			input.update(new Project(project).forms[0].structure);
			return input.values;
		};

		it('changes nothing when the structure is the same', () => {
			assert.deepStrictEqual(update(() => {}), fixture('input').values);
		});

		it('adds empty values for new variables', () => {
			assert.deepStrictEqual(
				update(variables => variables.push(newVariable([]))),
				Object.assign(fixture('input').values, {[NEW_VARIABLE]: [null]})
			);
			assert.deepStrictEqual(
				update(variables => variables.push(newVariable([newPartition()]))),
				Object.assign(fixture('input').values, {[NEW_VARIABLE]: [null, null]})
			);
		});

		it('drops the values of removed variables', () => {
			assert.deepStrictEqual(update(variables => variables.splice(0, 1)), {[SIMPLE_VARIABLE]: [1]});
			assert.deepStrictEqual(
				update(variables => variables.splice(1, 1)),
				{[VARIABLE]: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]}
			);
		});

		it('moves all data to the first element of a partition added at the end', () => {
			assert.deepStrictEqual(
				update(variables => variables[0].partitions.push(newPartition())),
				{
					[VARIABLE]: [1, 0, 2, 0, 3, 0, 4, 0, 5, 0, 6, 0, 7, 0, 8, 0, 9, 0, 10, 0, 11, 0, 12, 0],
					[SIMPLE_VARIABLE]: [1]
				}
			);
		});

		it('moves all data to the first element of a partition added at the beginning', () => {
			assert.deepStrictEqual(
				update(variables => variables[0].partitions.unshift(newPartition())),
				{
					[VARIABLE]: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
					[SIMPLE_VARIABLE]: [1]
				}
			);
		});

		it('leaves new partition elements empty, wherever they are added', () => {
			const _ = null;
			assert.deepStrictEqual(
				update(variables => variables[0].partitions[0].elements.push(newElement()))[VARIABLE],
				[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, _, _, _, _, _, _]
			);
			assert.deepStrictEqual(
				update(variables => variables[0].partitions[0].elements.splice(1, 0, newElement()))[VARIABLE],
				[1, 2, 3, 4, 5, 6, _, _, _, _, _, _, 7, 8, 9, 10, 11, 12]
			);
			assert.deepStrictEqual(
				update(variables => variables[0].partitions[1].elements.splice(1, 0, newElement()))[VARIABLE],
				[1, 2, _, _, 3, 4, 5, 6, 7, 8, _, _, 9, 10, 11, 12]
			);
		});

		it('drops the data of removed partition elements', () => {
			assert.deepStrictEqual(
				update(variables => variables[0].partitions[0].elements.splice(0, 1))[VARIABLE],
				[7, 8, 9, 10, 11, 12]
			);
		});

		it('follows partition elements when they are reordered', () => {
			assert.deepStrictEqual(
				update(variables => variables[0].partitions.forEach(p => p.elements.reverse()))[VARIABLE],
				[12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]
			);
		});

		it('follows partitions when they are reordered', () => {
			assert.deepStrictEqual(
				update(variables => variables[0].partitions.reverse())[VARIABLE],
				[1, 7, 3, 9, 5, 11, 2, 8, 4, 10, 6, 12]
			);
		});

		it('aggregates the data of removed partitions', () => {
			assert.deepStrictEqual(
				update(variables => variables[0].partitions.splice(2, 1))[VARIABLE],
				[3, 7, 11, 15, 19, 23]
			);
		});

		describe('with unanswered values', () => {
			const _ = null;
			const unanswered = [4, _, _, _, 0, 6, 7, 8, 9, 10, 11, 12];
			const updateUnanswered = changePartitions => update(
				variables => changePartitions(variables[0].partitions),
				values => { values[VARIABLE] = unanswered.slice(); }
			)[VARIABLE];

			it('keeps the difference between zero and no answer', () => {
				assert.deepStrictEqual(
					updateUnanswered(partitions => partitions[0].elements.reverse()),
					[7, 8, 9, 10, 11, 12, 4, _, _, _, 0, 6]
				);
				assert.deepStrictEqual(
					updateUnanswered(partitions => partitions[0].elements.push(newElement())),
					[4, _, _, _, 0, 6, 7, 8, 9, 10, 11, 12, _, _, _, _, _, _]
				);
			});

			it('keeps them in the first element of a new partition', () => {
				assert.deepStrictEqual(
					updateUnanswered(partitions => partitions.unshift(newPartition())),
					unanswered.concat(new Array(12).fill(0))
				);
			});

			// Aggregating (4, no answer), (no answer, no answer), (0, 6), (7, 8), (9, 10) and (11, 12).
			const expected = {
				sum: [4, _, 6, 15, 19, 23],
				average: [4, _, 3, 7.5, 9.5, 11.5],
				lowest: [4, _, 0, 7, 9, 11],
				highest: [4, _, 6, 8, 10, 12],
				last: [4, _, 6, 8, 10, 12]
			};

			Object.keys(expected).forEach(aggregation => {
				it('ignores them when removing a partition (' + aggregation + ')', () => {
					const project = fixture('project'), data = fixture('input');
					data.values[VARIABLE] = unanswered.slice();
					data.structure[VARIABLE][2].aggregation = aggregation;
					project.forms[0].elements[0].partitions.splice(2, 1);

					const input = new Input(data);
					input.update(new Project(project).forms[0].structure);
					assert.deepStrictEqual(input.values[VARIABLE], expected[aggregation]);
				});
			});
		});
	});

	describe('database', () => {
		let db;

		beforeEach(() => { db = mockDatabase([fixture('project')]); });
		afterEach(() => { db.restore(); });

		const refuses = async (data, detail) => {
			await assert.rejects(new Input(data).save(), error => {
				assert.strictEqual(error.message, 'invalid_reference');
				assert.deepStrictEqual(error.detail, [detail]);
				return true;
			});
			assert.strictEqual(db.docs[data._id], undefined);
		};

		it('saves the structure of the data source with the values', async () => {
			const data = fixture('input');
			delete data.structure;
			await new Input(data).save();

			const saved = db.docs[data._id];
			assert.deepStrictEqual(saved.values, fixture('input').values);
			assert.deepStrictEqual(saved.structure, fixture('input').structure);
			assert(!Number.isNaN(Date.parse(saved.updatedAt)));
		});

		it('does not send the structure to clients', () => {
			const result = new Input(fixture('input')).toAPI();
			assert.strictEqual(result.structure, undefined);
			assert.deepStrictEqual(result.values, fixture('input').values);
		});

		it('refuses missing variables', async () => {
			const data = fixture('input');
			delete data.values[SIMPLE_VARIABLE];
			await refuses(data, 'missing_variable_' + SIMPLE_VARIABLE);
		});

		it('refuses variables with the wrong number of values', async () => {
			const data = fixture('input');
			data.values[VARIABLE].pop();
			await refuses(data, 'variable_length_mismatch_' + VARIABLE);
		});

		it('refuses variables that are not in the data source', async () => {
			const data = fixture('input');
			data.values[NEW_VARIABLE] = [1];
			await refuses(data, 'extra_variable_' + NEW_VARIABLE);
		});

		it('lists the inputs of a project, reshaped to its current structure', async () => {
			await new Input(fixture('input')).save();
			const project = await Project.storeInstance.get(fixture('project')._id);
			project.forms[0].elements[0].partitions[0].elements.splice(0, 1);
			await project.save();

			const [stored] = await Input.storeInstance.listByProject(project._id);
			assert.deepStrictEqual(stored.values, fixture('input').values);
			const [updated] = await Input.storeInstance.listByProject(project._id, true);
			assert.deepStrictEqual(updated.values[VARIABLE], [7, 8, 9, 10, 11, 12]);
		});

		it('hides inputs that are out of the dates of the project', async () => {
			await new Input(fixture('input')).save();
			const project = await Project.storeInstance.get(fixture('project')._id);
			project.start = '2011-01-01';
			await project.save();

			assert.strictEqual((await Input.storeInstance.listByProject(project._id, true)).length, 0);
			assert.strictEqual((await Input.storeInstance.listByProject(project._id)).length, 1);
		});

		it('computes the progress of data entry', async () => {
			const data = fixture('input');
			data.values[VARIABLE].fill(null, 5);
			await new Input(data).save();

			assert.deepStrictEqual(
				await Input.storeInstance.listIdsByDataSource(data.project, data.form),
				{[data._id]: {progress: 6 / 13, blocked: false}}
			);
		});

		it('does not count unanswered values as progress after the structure changed', async () => {
			const data = fixture('input');
			data.values[VARIABLE].fill(null, 5);
			await new Input(data).save();
			const project = await Project.storeInstance.get(data.project);
			project.forms[0].elements[0].partitions[0].elements.reverse();
			await project.save();

			const {progress} = (await Input.storeInstance.listIdsByDataSource(data.project, data.form))[data._id];
			assert.strictEqual(progress, 6 / 13);
		});

		it('retrieves an input along with the previous one', async () => {
			const ids = [];
			for (const period of ['2010-01', '2010-02', '2010-03']) {
				const data = Object.assign(fixture('input'), {period});
				data._id = data._id.replace(/2010-02$/, period);
				ids.push(data._id);
				await new Input(data).save();
			}

			const {project, form, entity} = fixture('input');
			const last = await Input.storeInstance.getLasts(project, form, entity, '2010-03');
			assert.deepStrictEqual(last.map(i => i._id), [ids[2], ids[1]]);
			const next = await Input.storeInstance.getLasts(project, form, entity, '2010-04');
			assert.deepStrictEqual(next.map(i => i._id), [ids[2]]);
		});
	});
});
