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

import Store from './store';
import Project from '../model/project';
import Indicator from '../model/indicator';
import jsonpatch from 'fast-json-patch';
import Theme from '../model/theme';
import { continentList, countryList } from '../../utils/iso-countries';
import { findSimilarProjects, normalizeName } from '../../utils/clone-review';

function _toNames(entry) {
	return ['en', 'fr', 'es'].reduce((names, lang) => names.concat(entry[lang] || []), []).map(n => n.toLowerCase());
}
const _countryNames = new Map(Object.entries(countryList).map(([code, e]) => [code, _toNames(e)]));
const _continentNames = new Map(Object.entries(continentList).map(([code, e]) => [code, _toNames(e)]));

function _getStatus(project) {
	if (!project.active) return 'Deleted';
	return new Date(project.end) < new Date() ? 'Finished' : 'Ongoing';
}

let _projectsShortCache = null;
let _inputsUpdatedAtCache = null;

// Project revisions that were replaced only to store a stronger hash of a partner password.
const _passwordUpgrades = new Map();

export default class ProjectStore extends Store {

	get modelString() {
		return 'project';
	}

	get modelClass() {
		return Project;
	}

	/**
	 * Replace the stored hash of a partner password, without changing the password itself.
	 * This is not an edit of the project: it leaves no trace in the history, and must not get in
	 * the way of users who have the project open (see getCurrentRev).
	 */
	async upgradePartnerPassword(partner, newHash) {
		const doc = await this._db.get(partner.projectId);
		const user = doc.users.find(u => u.type === 'partner' && u.username === partner.username);

		// The password was changed since it was checked: leave the new one alone.
		if (!user || user.password !== partner.password)
			return;

		const oldRev = doc._rev;
		user.password = newHash;
		await this._db.insert(doc);
		_passwordUpgrades.set(doc._id + '@' + oldRev, doc._rev);
	}

	/**
	 * Clients save projects with the revision they loaded. If it was only replaced by password
	 * upgrades since then, return the latest one so that saving does not fail with a conflict.
	 * Clients never hold the hashes (see Project.toAPI), so there is nothing they could overwrite.
	 */
	getCurrentRev(projectId, rev) {
		while (_passwordUpgrades.has(projectId + '@' + rev))
			rev = _passwordUpgrades.get(projectId + '@' + rev);

		return rev;
	}

	async listRevisions(projectId, offset, limit) {
		if (typeof projectId !== 'string')
			throw new Error('missing_parameter');

		offset = Number.isNaN(offset * 1) ? 0 : offset * 1;
		limit = Number.isNaN(limit * 1) ? 20 : limit * 1;

		// Get revisions.
		// There is a special case to handle when offset = 0 (we need current project).
		let revisions;
		if (offset === 0) {
			let project;
			[project, revisions] = await Promise.all([
				this.get(projectId),
				this._db.callList({
					include_docs: true,
					startkey: 'rev:' + projectId + ':9999999999999999',
					endkey: 'rev:' + projectId + ':0000000000000000',
					descending: true,
					limit: limit
				})
			]);
			revisions.rows.unshift({ id: project._id, doc: project });
		}
		else
			revisions = await this._db.callList({
				include_docs: true,
				startkey: 'rev:' + projectId + ':9999999999999999',
				endkey: 'rev:' + projectId + ':0000000000000000',
				descending: true,
				skip: offset - 1,
				limit: limit + 1
			});

		// Compute diffs over time.
		let diffs = [];
		for (let i = 0; i < revisions.rows.length; ++i) {
			const doc = revisions.rows[i].doc;
			const time = new Date(parseInt(doc._id.substr(-16)));
			const user = doc.modifiedBy;

			// Clear fields that are different on revisions and projects to avoid messing with the patches.
			delete doc._id;
			delete doc.type;
			delete doc._rev;
			delete doc.modifiedBy;

			// Removing the Clone tag cannot be reverted, so it is kept out of the history: the Clone
			// origin card on the history page reports it instead.
			delete doc.cloneFinalization;

			// Revisions saved before passwords were stripped from them still hold partner hashes.
			hidePartnerPasswords(doc);

			if (i > 0) {
				const forwards = compare(doc, revisions.rows[i - 1].doc);

				// Skip saves that changed nothing left to show (eg. the one that removed the Clone tag).
				if (forwards.length)
					diffs.push({
						time: time,
						user: user,
						backwards: compare(revisions.rows[i - 1].doc, doc),
						forwards: forwards
					});
			}
		}

		return diffs;
	}

	async listVisibleIds(user) {
		if (user.type === 'partner')
			return [user.projectId];

		else if (user.type === 'user') {
			let dbRows;

			if (user.role === 'admin') {
				const dbResult = await this._db.callList({ startkey: 'project:!', endkey: 'project:~' });
				dbRows = dbResult.rows;
			}
			else {
				const [publicIds, privateIds] = await Promise.all([
					this._db.callView('projects_public'),
					this._db.callView('projects_private', { key: user._id })
				]);

				dbRows = [...publicIds.rows, ...privateIds.rows];
			}

			return dbRows.map(row => row.id);
		}

		else
			throw new Error('invalid_user');
	}

	_getProjectsShort() {
		// Cache the in-flight promise, not just its resolved value: a rejected query (eg. CouchDB
		// timing out while rebuilding a view index) must not stay cached forever, or every request
		// keeps re-awaiting the same dead promise until the process restarts. Clearing the cache on
		// rejection lets the next call retry against CouchDB instead.
		if (!_projectsShortCache)
			_projectsShortCache = this._db.callView('projects_short', {}).catch(error => {
				_projectsShortCache = null;
				throw error;
			});

		return _projectsShortCache;
	}

	/**
	 * Current name of a project, or null if it does not exist. Reads from the cached projects_short view.
	 */
	async getName(projectId) {
		const shortResult = await this._getProjectsShort();
		const row = shortResult.rows.find(row => row.value._id === projectId);
		return row ? row.value.name : null;
	}

	/**
	 * Gather what the owner of a cloned project must review before removing the Clone tag:
	 * the original project, whether the clone still carries its name, whether the original was
	 * modified since cloning, and the active projects that look like duplicates.
	 */
	async getCloneReview(project, visibleIds) {
		const shortResult = await this._getProjectsShort();
		const projects = shortResult.rows
			.map(row => row.value)
			.filter(p => visibleIds.has(p._id));

		const original = project.clonedFrom ? projects.find(p => p._id === project.clonedFrom) : null;

		return {
			original: original ? { _id: original._id, name: original.name, active: original.active } : null,
			sameNameAsOriginal: !!original && normalizeName(original.name) === normalizeName(project.name),
			originalModifiedSince: original ? await this.getModifiedSince(original._id, project.clonedAt) : null,
			similarProjects: findSimilarProjects(project, projects)
		};
	}

	/**
	 * Date of the first save of a project after the given date, or null if it was not modified since.
	 * Each save stores the previous version as rev:<projectId>:<timestamp of the save>.
	 */
	async getModifiedSince(projectId, date) {
		const time = (new Date(date).getTime() + 1).toString().padStart(16, '0');
		const result = await this._db.callList({
			startkey: 'rev:' + projectId + ':' + time,
			endkey: 'rev:' + projectId + ':9999999999999999',
			limit: 1
		});

		return result.rows.length ? new Date(parseInt(result.rows[0].id.substr(-16))).toISOString() : null;
	}

	/**
	 * Retrieve list of all projects summaries
	 * Most fields are missing from this query (hence, it returns POJOs instead of Project's instances).
	 *
	 * Used in the client to display list of projects.
	 */
	async listShort(userId, visibleIds, {
		skip = 0, limit = 12,
		continents = [], countries = [],
		statuses = ['Ongoing'],
		search = '',
		favoriteProjectIds = new Set()
	} = {}) {
		if (typeof userId !== 'string')
			throw new Error('missing_parameter');

		if (!_inputsUpdatedAtCache)
			_inputsUpdatedAtCache = this._db.callView('inputs_updated_at', { group: true }).catch(error => {
				_inputsUpdatedAtCache = null;
				throw error;
			});

		const [mainResult, updatedAtResult] = await Promise.all([this._getProjectsShort(), _inputsUpdatedAtCache]);
		let projects = mainResult.rows.map(row => Object.assign({}, row.value));

		// Apply ACL visibility filter before counting/slicing
		if (visibleIds)
			projects = projects.filter(p => visibleIds.has(p._id));

		// Resolve the current name of the project each clone was made from, for the "Cloned" badge.
		// Built from the ACL-filtered list, so a parent the user cannot see resolves to null and the
		// card omits the link rather than leaking a project name. Reads from the already-cached view,
		// so this costs no extra query.
		const namesById = new Map(projects.map(p => [p._id, p.name]));

		projects.forEach(p => {
			const updatedAt = updatedAtResult.rows.find(row => row.key === p._id);
			p.inputDate = updatedAt ? updatedAt.value : null;
			p.users = p.users.filter(u => u.id === userId);
			p.clonedFromName = p.clonedFrom ? namesById.get(p.clonedFrom) || null : null;
		});

		// Text filter: match name, region, or country/continent codes and full names (all languages)
		if (search) {
			const q = search.toLowerCase();
			projects = projects.filter(p =>
				p.name.toLowerCase().includes(q) ||
				(p.region && p.region.toLowerCase().includes(q)) ||
				(p.countries || []).some(c => c.toLowerCase().includes(q) || (_countryNames.get(c) || []).some(n => n.includes(q))) ||
				(p.continents || []).some(c => c.toLowerCase().includes(q) || (_continentNames.get(c) || []).some(n => n.includes(q)))
			);
		}

		// Continent/country filter
		if (continents.length > 0 || countries.length > 0) {
			if (continents.length === 0) {
				projects = projects.filter(p => (p.countries || []).some(c => countries.includes(c)));
			} else if (countries.length === 0) {
				projects = projects.filter(p => (p.continents || []).some(c => continents.includes(c)));
			} else {
				projects = projects.filter(p =>
					(p.countries || []).some(c => countries.includes(c)) &&
					(p.continents || []).some(c => continents.includes(c))
				);
			}
		}

		// Compute status counts before applying status filter (so UI can show all counts)
		const statusCounts = { Ongoing: 0, Finished: 0, Deleted: 0 };
		projects.forEach(p => { statusCounts[_getStatus(p)]++; });

		// Status filter
		if (statuses.length > 0)
			projects = projects.filter(p => statuses.includes(_getStatus(p)));

		projects.sort((a, b) => {
			const tierA = favoriteProjectIds.has(a._id) ? 0 : a.users.some(u => u.role === 'owner') ? 1 : 2;
			const tierB = favoriteProjectIds.has(b._id) ? 0 : b.users.some(u => u.role === 'owner') ? 1 : 2;
			return tierA - tierB || a.name.localeCompare(b.name);
		});

		// Keep a cloned project next to the project it was cloned from, without otherwise changing
		// the favorite / owner / alphabetical ordering above. clonedFrom is preserved across saves
		// (see the project save route), so the pairing lasts as long as the "Cloned" badge does:
		// once the owner removes the Clone tag (cloneFinalization), the project stands on its own.
		const present = new Set(projects.map(p => p._id));
		const childrenByParent = new Map();
		for (const p of projects) {
			if (p.clonedFrom && !p.cloneFinalization && p.clonedFrom !== p._id && present.has(p.clonedFrom)) {
				if (!childrenByParent.has(p.clonedFrom))
					childrenByParent.set(p.clonedFrom, []);
				childrenByParent.get(p.clonedFrom).push(p);
			}
		}
		if (childrenByParent.size) {
			const isChild = new Set();
			for (const arr of childrenByParent.values())
				for (const c of arr)
					isChild.add(c._id);

			const ordered = [];
			const append = p => {
				ordered.push(p);
				for (const c of childrenByParent.get(p._id) || [])
					append(c);
			};
			for (const p of projects)
				if (!isChild.has(p._id))
					append(p);

			projects = ordered;
		}

		const total = projects.length;

		return {
			items: projects.slice(skip, skip + limit),
			total,
			statusCounts
		};
	}
	
	/**
	 * Retrieve all projects that collect a given indicator.
	 * The projects are stripped down before sending (the subset is selected to ensure that client,
	 * has enought info to compute the cross-cutting indicator).
	 *
	 * Used in the client to display cross-cutting reporting.
	 */
	async listByIndicator(indicatorId, strippedDown) {
		if (typeof indicatorId !== 'string')
			throw new Error("missing_parameter");

		const indicator = await Indicator.storeInstance.get(indicatorId);
		let isRequired = false;

		for (let themeId of indicator.themes) {
			const theme = await Theme.storeInstance.get(themeId)
			if (theme.type === 'requiredTheme') isRequired = true;
		}

		let projects = await this.list();
		projects = projects.filter(p => p.active && (isRequired || p.themes.some(themeId => (indicator.themes.includes(themeId)))));

		// strip down project
		if (strippedDown) {
			projects.forEach(function (project) {
				var cc = {}
				if (project.crossCutting[indicatorId])
					cc[indicatorId] = project.crossCutting[indicatorId];
				project.crossCutting = cc;

				var used = {};
				if (project.crossCutting[indicatorId] && project.crossCutting[indicatorId].computation)
					for (var key in project.crossCutting[indicatorId].computation.parameters)
						used[project.crossCutting[indicatorId].computation.parameters[key].elementId] = true;

				project.logicalFrames = project.users = project.themes = [];
				project.forms.forEach(function (f) { f.elements = f.elements.filter(e => used[e.id]); });
				project.forms = project.forms.filter(f => f.elements.length);
				project.extraIndicators = [];
			});
		}

		return projects;
	}
	
	/**
	 * Retrieve all projects that collect a given indicator.
	 * The projects are stripped down before sending (the subset is selected to ensure that client,
	 * has enought info to compute the cross-cutting indicator).
	 *
	 * Used in the client to display cross-cutting reporting.
	 */
	async listByIndicators(indicators) {

		function getIsPercentage(computation){
		  return computation !== null && computation.formula.indexOf('100') !== -1
		}

		let isRequired = false;
		for (let indicator of indicators) {
			for (let themeId of indicator.themes) {
				const theme = await Theme.storeInstance.get(themeId)
				if (theme.type === 'requiredTheme') {
					isRequired = true;
					break;
				}
			}
			if (isRequired) break;
		}

		let projects = await this.list();
		
		projects = projects.filter(p =>
			p.active && (isRequired ||
			p.themes.some(themeId => indicators.some(indicator => indicator.themes.includes(themeId))))
		);

		projects.forEach(project => {
			const crossCutting = {};
			for (let indicator of indicators) {
				if (project.crossCutting[indicator._id]) {
					crossCutting[indicator._id] = project.crossCutting[indicator._id];
					crossCutting[indicator._id].isPercentage = getIsPercentage(crossCutting[indicator._id].computation);
				}
			}
			project.crossCutting = crossCutting;
			// indicatorIds.filter(id => project.crossCutting[id]).map(id => project.crossCutting[id]);
			project.logicalFrames = [];
			project.forms = [];
			project.extraIndicators = [];
		});

		return projects;
	}

	/**
	 * Retrieve all projects that are associated with a given theme
	 * This is used to update the projects when deleting a theme
	 */
	async listByTheme(themeId) {
		if (typeof themeId !== 'string')
			throw new Error("missing_parameter");

		const result = await this._db.callView('project_by_theme', { key: themeId, include_docs: true });
		return result.rows.map(row => new Project(row.doc));
	}

	invalidateProjectsCache() {
		_projectsShortCache = null;
	}

	invalidateInputsCache() {
		_inputsUpdatedAtCache = null;
	}

	async hasInputs(projectId, dataSourceId) {
		let id = `input:${projectId}`;
		if (dataSourceId) {
			id += `:${dataSourceId}`;
		}
		const result = await this._db.callList({
			startkey: `${id}!`,
			endkey: `${id}~`,
			limit: 1
		});
		return result.rows.length > 0 ? true : false;
	}

}


/**
 * Replace partner password hashes by null, as Project.toAPI() does.
 * History is readable by anyone who can see the project, so it must never carry them.
 */
export function hidePartnerPasswords(doc) {
	if (Array.isArray(doc.users))
		doc.users = doc.users.map(user => user.type === 'partner' ? Object.assign({}, user, {password: null}) : user);
}

function hashFunction(obj) {
	if (typeof obj === 'string')
		return obj;
	else
		return obj.id || obj.username || obj.display || obj.name;
};

/**
 * Compare two arrays of objects, and create remove, add and move operations
 * to patch from the first to the second.
 */
function compareArray(before, after, changes, prefix) {
	var beforeIds = before.map(hashFunction),
		afterIds = after.map(hashFunction);

	// if the hash function is not working, DO NOT TRY
	// jsonpatch will take over
	if (beforeIds.indexOf(undefined) !== -1 || afterIds.indexOf(undefined) !== -1)
		return;

	// if the arrays are the same, do nothing
	if (beforeIds.toString() === afterIds.toString()) 
		return;

	// start by removing items
	for (var beforeIndex = 0; beforeIndex < beforeIds.length; ++beforeIndex) {
		var id = beforeIds[beforeIndex], afterIndex = afterIds.indexOf(id);

		if (afterIndex === -1) {
			// element was removed
			beforeIds.splice(beforeIndex, 1);
			before.splice(beforeIndex, 1);
			changes.push({ op: 'remove', path: prefix + beforeIndex });
			beforeIndex--; // we need to recheck the same place in the table.
		}
	}

	// add missing items at the end
	for (var afterIndex = 0; afterIndex < afterIds.length; ++afterIndex) {
		var id = afterIds[afterIndex], beforeIndex = beforeIds.indexOf(id);

		if (beforeIndex === -1) {
			// element was added
			beforeIds.push(id);
			before.push(after[afterIndex]);
			changes.push({ op: 'add', path: prefix + beforeIds.length, value: after[afterIndex] });
		}
	}

	// reorder items
	for (var afterIndex = 0; afterIndex < afterIds.length; ++afterIndex) {
		var id = afterIds[afterIndex], beforeIndex = beforeIds.indexOf(id);

		if (afterIndex !== beforeIndex) {
			// vire l'item de before
			var item = before.splice(beforeIndex, 1)[0];
			beforeIds.splice(beforeIndex, 1);

			// le remet au bon endroit
			before.splice(afterIndex, 0, item);
			beforeIds.splice(afterIndex, 0, id);
			changes.push({ op: 'move', from: prefix + beforeIndex, path: prefix + afterIndex })
		}
	}
};


function compareRec(before, after, changes, prefix = '/') {
	if (Array.isArray(before) && Array.isArray(after)) {
		compareArray(before, after, changes, prefix);

		for (var i = 0; i < before.length; ++i)
			compareRec(before[i], after[i], changes, prefix + i + '/')
	}
	else if (typeof before === 'object' && typeof after === 'object') {
		for (var key in before)
			if (after[key])
				compareRec(before[key], after[key], changes, prefix + key + '/');
	}
};

function compare(before, after) {
	before = JSON.parse(JSON.stringify(before)); // clone

	let moves = [];
	compareRec(before, after, moves, '/');

	const operations = moves.concat(jsonpatch.compare(before, after));



	return operations;
};