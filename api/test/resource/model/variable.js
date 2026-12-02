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
import Variable from '../../../lib/resource/model/variable';

describe('Variable', () => {
	let variable, changed;

	beforeEach(() => {
		variable = new Variable(fixture('project').forms[0].elements[0]);
		changed = new Variable(fixture('project').forms[0].elements[0]);
	});

	it('refuses invalid data', () => {
		const data = fixture('project').forms[0].elements[0];
		assert.throws(() => new Variable(Object.assign(data, {timeAgg: 'unknown'})), /invalid_data/);
	});

	describe('numValues', () => {

		it('is the product of the size of the partitions', () => {
			assert.strictEqual(variable.numValues, 12);
		});

		it('is one without partitions', () => {
			variable.partitions = [];
			assert.strictEqual(variable.numValues, 1);
		});
	});

	// Inputs are reshaped when the structure of their variables changes.
	describe('structure', () => {

		it('describes the partitions', () => {
			assert.deepStrictEqual(variable.structure, fixture('input').structure[variable.id]);
		});

		it('does not depend on names', () => {
			changed.name = 'changed';
			changed.partitions[0].name = 'changed';
			changed.partitions[0].elements[0].name = 'changed';
			assert.deepStrictEqual(changed.structure, variable.structure);
		});

		const changes = {
			'adding a partition': v => v.partitions.push({
				id: '1dc4bb4f-9b03-458f-bd88-bbb3ad00b14c', name: 'location', groups: [], aggregation: 'sum',
				elements: [{id: '271e66b0-94b0-46d8-9670-dc21aaad0168', name: 'madrid'}]
			}),
			'removing a partition': v => v.partitions.splice(0, 1),
			'reordering partitions': v => v.partitions.reverse(),
			'changing the aggregation of a partition': v => { v.partitions[0].aggregation = 'average'; },
			'adding a partition element': v => v.partitions[0].elements.push({id: '78d55053-ee42-480e-9028-c78dcae290c1', name: 'new'}),
			'removing a partition element': v => v.partitions[0].elements.splice(0, 1),
			'reordering partition elements': v => v.partitions[0].elements.reverse()
		};

		Object.keys(changes).forEach(name => {
			it('changes when ' + name, () => {
				changes[name](changed);
				assert.notDeepStrictEqual(changed.structure, variable.structure);
			});
		});
	});
});
