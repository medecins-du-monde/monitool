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
import {fixture} from '../../mock-database';
import DataSource from '../../../lib/resource/model/data-source';

const [FIRST_ID, LAST_ID] = ['c0cdae8e-4ebb-41e3-a68e-d8247d3ca7ce', 'a83cda13-fbc7-477d-b158-33077a243c81'];

describe('DataSource', () => {
	const create = (changes = {}) => {
		const project = fixture('project');
		return new DataSource(Object.assign(project.forms[0], changes), project);
	};

	it('refuses sites that are not in the project', () => {
		assert.throws(() => create({entities: ['271e66b0-94b0-46d8-9670-dc21aaad0168']}), /invalid_data/);
	});

	describe('structure', () => {

		it('matches the structure stored in inputs', () => {
			assert.deepStrictEqual(create().structure, fixture('input').structure);
		});

		it('does not depend on the name of the data source, nor on the order of its variables', () => {
			const changed = create({name: 'changed'});
			changed.elements.reverse();
			assert.deepStrictEqual(changed.structure, create().structure);
		});

		it('only holds the current variables', () => {
			const changed = create();
			changed.elements.splice(0, 1);
			assert.deepStrictEqual(Object.keys(changed.structure), [LAST_ID]);
		});
	});

	describe('getVariableById', () => {

		it('finds variables', () => {
			const dataSource = create();
			assert.strictEqual(dataSource.getVariableById(FIRST_ID), dataSource.elements[0]);
			assert.strictEqual(dataSource.getVariableById(LAST_ID), dataSource.elements[1]);
		});

		it('returns undefined for unknown ids', () => {
			assert.strictEqual(create().getVariableById('unknown'), undefined);
		});
	});

	describe('isValidSlot', () => {

		it('only accepts periods that match the periodicity', () => {
			assert.strictEqual(create().isValidSlot('2010-02'), true);
			assert.strictEqual(create().isValidSlot('2010-02-01'), false);
			assert.strictEqual(create({periodicity: 'quarter'}).isValidSlot('2010-Q1'), true);
			assert.strictEqual(create({periodicity: 'quarter'}).isValidSlot('2010-02'), false);
		});

		it('expects days when the periodicity is free', () => {
			assert.strictEqual(create({periodicity: 'free'}).isValidSlot('2010-02-01'), true);
			assert.strictEqual(create({periodicity: 'free'}).isValidSlot('2010-02'), false);
		});
	});
});
