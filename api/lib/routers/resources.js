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


import Router from "koa-router";

import Indicator from "../resource/model/indicator";
import Input from "../resource/model/input";
import Project from "../resource/model/project";
import Theme from "../resource/model/theme";
import User from "../resource/model/user";
import { CLONE_TAG_CONFIRMATIONS } from "../utils/clone-review";

const router = new Router();

/**
 * Add the current name of the project a clone was made from, for the clone banner and history.
 * Computed per request (never stored), and left out when the user cannot see the original.
 */
async function withClonedFromName(ctx, project) {
	if (project.clonedFrom && ctx.visibleProjectIds.has(project.clonedFrom))
		project.clonedFromName = await Project.storeInstance.getName(project.clonedFrom);

	return project;
}

/**
 * Get current logged in account information
 * This is used by the client to check if current session is valid and learn user name for display purposes.
 */
router.get('/resources/myself', async ctx => {
	ctx.response.body = ctx.state.user;
});

router.put('/resources/myself', async ctx => {
	if (ctx.state.user.type !== 'user' || !ctx.state.user._rev)
		throw new Error('forbidden');

	const user = await User.storeInstance.get(ctx.state.user._id);
	user.favoriteProjects = Array.isArray(ctx.request.body.favoriteProjects)
		? ctx.request.body.favoriteProjects
		: [];
	await user.save();
	ctx.response.body = user.toAPI();
});

/**
 * Retrieve multiple projects.
 *
 * Multiple modes are supported
 * 		- no parameter: Retrieve all projects.
 *		- ?mode=short: Retrieve all projects (only country, name, themes, and current user).
 *		- ?mode=crossCutting&indicatorId=123: Retrieve projects that collect indicator 123 (bare minimum to compute indicator from cubes).
 */
router.get('/resources/project', async ctx => {
	let projects;
	
	if (ctx.state.user.type === 'user' && ctx.request.query.mode === 'short') {
		const q = ctx.request.query;
		const result = await Project.storeInstance.listShort(
			ctx.state.user._id,
			ctx.visibleProjectIds,
			{
				skip:               Number(q.skip)  || 0,
				limit:              Number(q.limit) || 12,
				continents:         [].concat(q.continents || []),
				countries:          [].concat(q.countries  || []),
				statuses:           q.statuses ? [].concat(q.statuses) : ['Ongoing'],
				search:             q.search || '',
				favoriteProjectIds: new Set(ctx.state.user.favoriteProjects || [])
			}
		);
		ctx.response.body = result;
	} else {
		if (ctx.request.query.mode === 'crossCutting')
			projects = await Project.storeInstance.listByIndicator(ctx.request.query.indicatorId, true);
		else if (ctx.request.query.mode === undefined)
			projects = await Project.storeInstance.list();
		else
			throw new Error('invalid_mode');

		// listShort, listByIndicator and list require a post processing step
		// to hide passwords (which is not the case for listShort)
		projects = projects.map(p => p.toAPI());

		// Filter projects depending on ACL.
		ctx.response.body = projects.filter(p => ctx.visibleProjectIds.has(p._id));
	}
})

router.get('/resources/project/:id/hasInputs', async ctx => {
	const response = await Project.storeInstance.hasInputs(ctx.params.id);
	ctx.response.body = response;
})

router.get('/resources/project/:id/hasInputs/:formId', async ctx => {
	const response = await Project.storeInstance.hasInputs(ctx.params.id, ctx.params.formId);
	ctx.response.body = response;
})

/**
 * Retrieve one project
 */
router.get('/resources/project/:id', async ctx => {
	const project = await Project.storeInstance.get(ctx.params.id);

	// add name of users
	const projectUserIds = project.users.map(u => u.id).filter(u => !!u);
	const users = await User.storeInstance.list();
	users.forEach(u => {
		if (projectUserIds.includes(u._id)) {
			const projUser = project.users.find(pu => pu.id === u._id);
			projUser.name = u.name;
		}
	})

	if (!ctx.visibleProjectIds.has(ctx.params.id))
		throw new Error('forbidden');

	ctx.response.body = await withClonedFromName(ctx, project.toAPI());
});


/**
 * Retrieve one project
 */
router.get('/resources/project/:id/revisions', async ctx => {
	const revisions = await Project.storeInstance.listRevisions(
		ctx.params.id,
		ctx.request.query.offset,
		ctx.request.query.limit
	);

	if (!ctx.visibleProjectIds.has(ctx.params.id))
		throw new Error('forbidden');

	ctx.response.body = revisions;
});


/**
 * Retrieve what the owner of a cloned project must review before removing the Clone tag.
 */
router.get('/resources/project/:id/clone-review', async ctx => {
	if (!ctx.visibleProjectIds.has(ctx.params.id))
		throw new Error('forbidden');

	const project = await Project.storeInstance.get(ctx.params.id);
	if (!project.clonedAt)
		throw new Error('invalid_data');

	ctx.response.body = await Project.storeInstance.getCloneReview(project, ctx.visibleProjectIds);
});

/**
 * Remove the Clone tag once the owner has reviewed the configuration of a cloned project.
 * The clone metadata is kept for traceability. No revision is stored: the removal cannot be reverted,
 * so it is shown on the history page from cloneFinalization rather than as a history entry.
 */
router.post('/resources/project/:id/remove-clone-tag', async ctx => {
	const project = await Project.storeInstance.get(ctx.params.id);
	if (ctx.state.user.type !== 'user' || 'owner' !== project.getRole(ctx.state.user))
		throw new Error('forbidden');

	const confirmations = (ctx.request.body && ctx.request.body.confirmations) || {};
	if (!project.clonedAt || project.cloneFinalization || !CLONE_TAG_CONFIRMATIONS.every(c => confirmations[c] === true))
		throw new Error('invalid_data');

	const finalizedProject = new Project(Object.assign({}, project, {
		cloneFinalization: {
			at: new Date().toISOString(),
			by: ctx.state.user._id,
			byName: ctx.state.user.name || ctx.state.user._id
		}
	}));
	await finalizedProject.save(true);
	Project.storeInstance.invalidateProjectsCache();

	ctx.response.body = await withClonedFromName(ctx, finalizedProject.toAPI());
});

/**
 * Save a project
 */
router.put('/resources/project/:id', async ctx => {
	// User is cloning a project
	if (ctx.request.query.from) {
		// Check that destination id is valid.
		if (!/^project:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(ctx.params.id))
			throw new Error('invalid_data');

		// This is a project creation, make sure that user is not a partner and has permission.
		const u = ctx.state.user;
		const isAllowed = u.type === 'user' && (u.role === 'admin' || u.role === 'project');
		if (!isAllowed)
			throw new Error('forbidden');

		// If the destination id is taken, this is forbidden (we won't overwrite).
		try {
			await Project.storeInstance.get(ctx.params.id);
			throw new Error('forbidden');
		}
		catch (error) {
			if (error.message !== 'missing')
				throw error;
		}

		// Let fetch the origin project, and check that our user can access it legally (admins can access all projects)
		const project = await Project.storeInstance.get(ctx.request.query.from);
		if (project.visibility === 'private' && u.role !== 'admin' && !project.users.find(pu => pu.id === u._id))
			throw new Error('forbidden');

		// Clone the project
		project._id = ctx.params.id;
		delete project._rev;
		project.users = [{type: "internal", id: ctx.state.user._id, role: "owner"}];

		project.clonedAt = new Date().toISOString();
		project.clonedBy = ctx.state.user._id;
		project.clonedByName = ctx.state.user.name;
		project.clonedWithData = ctx.request.query.with_data === 'true';
		project.clonedFrom = ctx.request.query.from;
		delete project.cloneFinalization; // the origin may itself be a finalized clone

		await project.save();
		Project.storeInstance.invalidateProjectsCache();

		// Recreate all inputs asynchronously. No need to have the user waiting.
		if (ctx.request.query.with_data == 'true') {
			Project.storeInstance.invalidateInputsCache();
			Input.storeInstance.listByProject(ctx.request.query.from).then(inputs => {
				inputs.forEach(input => {
					input._id = 'input:' + project._id + ':' + input.form + ':' + input.entity + ':' + input.period;
					delete input._rev;
					input.project = project._id;
				});

				Input.storeInstance.bulkSave(inputs);
			});
		}

		ctx.response.body = await withClonedFromName(ctx, project.toAPI());
	}
	// User is saving a project
	else {
		// Validate that the _id in the payload is the same as the id in the URL.
		if (ctx.request.body._id !== ctx.params.id)
			throw new Error('id_mismatch');

		// Get old project
		let oldProject = null;
		try {
			oldProject = await Project.storeInstance.get(ctx.params.id);
		}
		catch (error) {
			if (error.message !== 'missing')
				throw error;
		}

		// Check ACLS
		if (oldProject) {
			// This is a project update, we need to make sure that user is owner.
			if ('owner' !== oldProject.getRole(ctx.state.user))
				throw new Error('forbidden');
		}
		else {
			// This is a project creation, make sure that user is not a partner and has permission.
			let u = ctx.state.user;
			let isAllowed = u.type === 'user' && (u.role === 'admin' || u.role === 'project');
			if (!isAllowed)
				throw new Error('forbidden');
		}

		// clonedFromName is computed per response (see withClonedFromName) and never stored. Clients that
		// round-trip a fetched project (eg. delete / restore) send it back, so drop it before validation.
		delete ctx.request.body.clonedFromName;

		// Clone metadata is server-owned: the client never sends it back, so carry it over from the
		// stored document. Editing a project must not clear the "Cloned" badge, nor the clone's
		// pinned position under its parent in the project list. The delete branch also stops a
		// client from inventing clone metadata on a project that never had any.
		if (oldProject) {
			for (const field of ['clonedAt', 'clonedBy', 'clonedByName', 'clonedWithData', 'clonedFrom', 'cloneFinalization']) {
				if (oldProject[field] !== undefined)
					ctx.request.body[field] = oldProject[field];
				else
					delete ctx.request.body[field];
			}
		}

		// A partner logging in may have replaced the revision that this client is editing.
		if (ctx.request.body._rev)
			ctx.request.body._rev = Project.storeInstance.getCurrentRev(ctx.params.id, ctx.request.body._rev);

		const newProject = new Project(ctx.request.body);
		await newProject.save(false, ctx.state.user);
		Project.storeInstance.invalidateProjectsCache();

		ctx.response.body = await withClonedFromName(ctx, newProject.toAPI());
	}
})

/**
 * Retrieve a list of inputs, or inputs ids.
 *
 * Multiple modes are supported
 * 		- ids_by_form: retrieve all input ids that match a given projectId and formId
 * 		- current+last: retrieve a given input and the previous one (with projectId, formId, entityId & period)
 */
router.get('/resources/input', async ctx => {
	const q = ctx.request.query;

	if (q.mode && q.mode.startsWith('ids_by_')) {
		let ids;
		if (q.mode === 'ids_by_form'){
			ids = await Input.storeInstance.listIdsByDataSource(q.projectId, q.formId);
		}
		else
			throw new Error('invalid_mode');

		ctx.response.body = Object.keys(ids)
			.filter(inputId => ctx.visibleProjectIds.has(inputId.substr(6, 44)))
			.reduce((m, e) => { m[e] = ids[e]; return m; }, {});
	}
	else {
		let inputs;
		if (q.mode === 'current+last')
			inputs = await Input.storeInstance.getLasts(q.projectId, q.formId, q.entityId, q.period, true);
		else if (q.mode === 'all')
			inputs = await Input.storeInstance.listByDatasource(q.projectId, q.formId);
		else
			throw new Error('invalid_mode');

		ctx.response.body = inputs
			.filter(input => ctx.visibleProjectIds.has(input.project))
			.map(input => input.toAPI());
	}
});


/**
 * Clone inputs for a datasource
 */
router.put('/resources/input', async ctx => {
	const body = ctx.request.body;
	if (!body || !body.projectId)
		throw new Error('forbidden');

	// Check ACLs
	const project = await Project.storeInstance.get(body.projectId);
	const projectUser = project.getProjectUser(ctx.state.user);
	const projectRole = project.getRole(ctx.state.user);

	const allowed =
		(projectRole === 'owner') ||
		(projectRole === 'input' && projectUser.entities.includes(input.entity) && projectUser.dataSources.includes(input.form));

	if (!allowed)
		throw new Error('forbidden');

	if (body.mode && body.mode === 'clone_datasource_input' && body.formId && body.newFormId) {
		Input.storeInstance.listByDatasource(body.projectId, body.formId).then(inputs => {
			inputs.forEach(input => {
				input._id = 'input:' + body.projectId + ':' + body.newFormId + ':' + input.entity + ':' + input.period;
				delete input._rev;
				input.project = body.projectId;
				input.form = body.newFormId;
				Object.keys(input.values).forEach(function(key, index) {
					input.values[body.newElementsId[index]] = input.values[key];
					delete input.values[key];
				});
				Object.keys(input.structure).forEach(function(key, index) {
					input.structure[body.newElementsId[index]] = input.structure[key];
					delete input.structure[key];
				});
			});

			Input.storeInstance.bulkSave(inputs);
		});
		Project.storeInstance.invalidateInputsCache();
	}
	else {
		throw new Error('invalid_mode');
	}

	if (!ctx.response.body)
		ctx.response.body = project.toAPI();
})


/**
 * Retrieve one input by id
 */
router.get('/resources/input/:id', async ctx => {
	const input = await Input.storeInstance.get(ctx.params.id);

	// Update the input before sending
	const project = await Project.storeInstance.get(input.project);
	input.update(project.getDataSourceById(input.form).structure);

	// Check if user is allowed (lazy way).
	if (!ctx.visibleProjectIds.has(input.project))
		throw new Error('forbidden');

	ctx.response.body = input.toAPI();
});


/**
 * Save an input
 */
router.put('/resources/input/:id', async ctx => {
	// Validate that the _id in the payload is the same as the id in the URL.
	if (ctx.request.body.value._id !== ctx.params.id)
		throw new Error('id_mismatch');
	let prevInput;
	await Input.storeInstance.get(ctx.params.id).then(function(input) {
		prevInput = input;
	}).catch(function(error) {});
	let input;
	// Depends on the action we update the full input, or just the blocked state.
	if (ctx.request.body.action === 'saveInput') {
		input = new Input(ctx.request.body.value);
	} else if (ctx.request.body.action === 'toggleBlock') {
		if (!prevInput) {
			throw new Error('forbidden');
		}
		input =  new Input(Object.assign(prevInput, {blocked: ctx.request.body.value.blocked}))
	}
	const project = await Project.storeInstance.get(input.project);

	// Update input structure for toggleBlock.
	if (ctx.request.body.action === 'toggleBlock') {
		input.update(project.getDataSourceById(input.form).structure);
	}

	// Check ACLs
	const projectUser = project.getProjectUser(ctx.state.user);
	const projectRole = project.getRole(ctx.state.user);

	const allowed =
		(projectRole === 'owner') ||
		(projectRole === 'input' && projectUser.entities.includes(input.entity) && projectUser.dataSources.includes(input.form) && (prevInput ? !prevInput.blocked : true));

	if (!allowed)
		throw new Error('forbidden');

	await input.save();
	Project.storeInstance.invalidateInputsCache();
	ctx.response.body = input.toAPI();
})

/**
 * Delete an input.
 */
router.delete('/resources/input/:id', async ctx => {
	const input = await Input.storeInstance.get(ctx.params.id);
	const project = await Project.storeInstance.get(input.project);

	// Check ACLs
	const projectUser = project.getProjectUser(ctx.state.user);
	const projectRole = project.getRole(ctx.state.user);

	const allowed =
		(projectRole === 'owner') ||
		(projectRole === 'input' && projectUser.entities.includes(input.entity) && projectUser.dataSources.includes(input.form) && !input.blocked);

	if (!allowed)
		throw new Error('forbidden');

	ctx.response.body = await input.destroy();
	Project.storeInstance.invalidateInputsCache();
})

/**
 * List indicators, themes, users
 * (Those are public data).
 */
router.get('/resources/:modelName(indicator|theme|user)', async ctx => {
	const Model = {indicator: Indicator, theme: Theme, user: User}[ctx.params.modelName];

	const models = await Model.storeInstance.list();
	ctx.response.body = models.map(m => m.toAPI());
})

/**
 * Get an indicator, theme or user.
 */
router.get('/resources/:modelName(indicator|theme|user)/:id', async ctx => {
	const Model = {indicator: Indicator, theme: Theme, user: User}[ctx.params.modelName];

	const model = await Model.storeInstance.get(ctx.params.id);
	ctx.response.body = model.toAPI();
})

/**
 * Save an indicator, theme or user (need to be admin).
 */
router.put('/resources/:modelName(indicator|theme|user)/:id', async ctx => {
	// Only admin accounts can touch indicators, themes and users.
	if (ctx.state.user.role !== 'admin')
		throw new Error('forbidden');

	// Validate that the _id in the payload is the same as the id in the URL.
	if (ctx.request.body._id !== ctx.params.id)
		throw new Error('id_mismatch');

	// Save the model.
	const Model = {indicator: Indicator, theme: Theme, user: User}[ctx.params.modelName];
	const model = new Model(ctx.request.body);
	await model.save();

	ctx.response.body = model.toAPI();
})

/**
 * Delete an indicator, theme or user (need to be admin).
 */
router.delete('/resources/:modelName(indicator|theme)/:id', async ctx => {
	// Only admin accounts can touch indicators, themes and users.
	if (ctx.state.user.role !== 'admin')
		throw new Error('forbidden');

	// Save the model.
	const Model = {indicator: Indicator, theme: Theme, user: User}[ctx.params.modelName];
	const model = await Model.storeInstance.get(ctx.params.id);

	ctx.response.body = await model.destroy()
});


export default router;