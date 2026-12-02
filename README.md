# Monitool

![Preview](./documentation/monitool-preview.png)

Monitool is an indicator monitoring application for humanitarian organisations built around 2014-2015, and regulary updated from user feedback since.

It is used to follow the indicators of most international programs as well as few domestic programs of Medecins du Monde France.

A demo version can be seen at http://monitool-training.medecinsdumonde.net (no account is required to login).


### Contributing

Documentation is available to help diving into the code

1. [Working on the frontend](./documentation/01-frontend.md)
2. [Working on the backend](./documentation/02-backend.md)


### Configuration

Monitool's API takes the following env variables:

```
MONITOOL_DEBUG                                      Enable/Disable stacktrack on API errors [default=false]
MONITOOL_BASE_URL                                   Used for redirecting user after 3rd party authentication [default=http://localhost:8000]

MONITOOL_PORT                                       Binded port for the API [default=8000]
MONITOOL_COOKIE_SECRET                              Secret to encrypt the cookies [no_default]
MONITOOL_COOKIE_SECRET_FILE                         Path to file containing the secret (allow using docker secrets)

MONITOOL_COUCHDB_HOST                               Self-explanatory [default=localhost]
MONITOOL_COUCHDB_PORT                               Self-explanatory [default=5984]
MONITOOL_COUCHDB_DATABUCKET                         Self-explanatory [default=monitool]
MONITOOL_COUCHDB_USER                               Self-explanatory [default=]
MONITOOL_COUCHDB_PASS                               Self-explanatory [default=]
MONITOOL_COUCHDB_PASS_FILE                          Path to file containing the secret (allow using docker secrets)

MONITOOL_AUTH_ADMINISTRATOR                         Login of account that will always be an admin, disregarding entry in database.

MONITOOL_AUTH_PROVIDERS_AZUREAD                     Boolean to enable Passport.js for AzureAD [default=false]
MONITOOL_AUTH_PROVIDERS_AZUREAD_LABEL               Label of button to log in with AzureAD on homepage [default="Use azure account"]
MONITOOL_AUTH_PROVIDERS_AZUREAD_DOMAIN              Which domain is allowed on AzureAD [default="hotmail.com"]
MONITOOL_AUTH_PROVIDERS_AZUREAD_TENANTID            Which tenant is allowed on AzureAD [default="common"]. Do not leave that in production!
MONITOOL_AUTH_PROVIDERS_AZUREAD_CLIENTID            ClientId of the OAuth2 app created in Azure for monitool
MONITOOL_AUTH_PROVIDERS_AZUREAD_CLIENTSECRET        ClientSecret of the same app
MONITOOL_AUTH_PROVIDERS_AZUREAD_CLIENTSECRET_FILE   Path to file to the client secret (allow usign docker secrets)

MONITOOL_AUTH_PROVIDERS_TRAINING                    Boolean to enable training mode (login as administrator w/o an account) [default=false]
MONITOOL_AUTH_PROVIDERS_TRAINING_LABEL              Label of button to log in [default="Use training account (admin)"]
MONITOOL_AUTH_PROVIDERS_TRAINING_ACCOUNT            Login of account used for training [default="training"]
```

### Install & Run

#### Development

To develop on Monitool, no need to install NodeJS or CouchDB.

To start a local instance, you can use either Docker Swarm or docker-compose:

```
# Clone the repo and go to the working directory
git clone git@github.com:medecins-du-monde/monitool.git
cd monitool
cd docker
```

##### With Docker Swarm
```
docker swarm init
docker stack deploy -c docker/compose-develop.yml monitool-dev
```
##### With Docker compose

```
The command docker-compose up --build
```

Both frontend and server source folders are binded from your filesystem: the frontend and backend code will autoreload when changes are made to the sources.

#### Production

To run monitool on a production server no need to compile on the host.
Prebuilt images are available on Docker Hub.

The compose files available on the repository are *for small deployment*.
All containers are kept in the same host, and a local docker volume is used for the database.

```
wget https://raw.githubusercontent.com/medecins-du-monde/monitool/master/docker/compose-production.yml
wget https://raw.githubusercontent.com/medecins-du-monde/monitool/master/docker/nginx.conf
wget https://raw.githubusercontent.com/medecins-du-monde/monitool/master/docker/redis.conf

printf "your-azuread-client-id" | docker secret create azuread_clientid -
printf "your-azuread-client-secret" | docker secret create azuread_clientsecret -
printf "a-long-random-string" | docker secret create monitool_cookiesecret -

docker stack deploy -c compose-production.yml monitool-prod
```

##### Upgrading Node

The API runs on the Node version of its container, whatever is installed on the server. That version is set by the
`image` of the `api` service in `docker/compose-production.yml`. This file is specific to each server and is not updated
by deployments: changes made to `compose-production.yml.dist` must be copied to it by hand.

To move a server from Node 10 to Node 24:

1. Check that the image starts on this server. This should print a version number, and changes nothing else:
   `docker run --rm node:24-alpine node -e 'require("crypto").scrypt("a", "b", 32, () => console.log(process.version))'`
2. Replace `image: node:10` by `image: node:24-alpine` in `docker/compose-production.yml`.
3. Deploy: `docker stack deploy --resolve-image never -c compose-production.yml monitool-prod`
4. Follow the startup with `docker service logs -f monitool-prod_api`, then check logins, data entry, reports and exports.

To go back, restore the previous image and deploy again. This stops being possible once the API depends on packages that
require a recent version of Node.

##### Updating dependencies

Packages are installed when the API container starts. Deploying does not restart it unless the compose file changed, so
after an update of `yarn.lock`, run `docker service update --force monitool-prod_api`.


#### Starting CouchDB

When first starting CouchDB, it is required to configure the admin account.

This can be easily done by:
- Going to http://localhost:5984/_utils
- Configure as single node
- Configure admin account
- Update docker-compose file with the chosen credentials

Failing to do so will cause CouchDB to flood the logs with the following error:

```
[error] 2020-04-22T13:26:16.631859Z nonode@nohost <0.215.0> --------
Supervisor couch_secondary_services had child index_server started with
couch_index_server:start_link() at <0.217.0> exit with reason
{'EXIT',{{'EXIT',{database_does_not_exist,[{mem3_shards,load_shards_from_db,
"_replicator",[{file,"src/mem3_shards.erl"},{line,395}]},{mem3_shards,
load_shards_from_disk,1,[{file,"src/mem3_shards.erl"},{line,370}]},
{mem3_shards,for_db,2,[{file,"src/mem3_shards.erl"},{line,54}]},
{mem3_shards,local,1,[{file,"src/mem3_shards.erl"},{line,146}]},
{couch_index_server,handle_db_event,3,[{file,"src/couch_index_server.erl"},
{line,281}]},{couch_event_listener_mfa,handle_event,3,
[{file,"src/couch_event_..."},...]},...]}},...}} 
at couch_event_listener:do_event/3(line:150) in context child_terminated
```


### General Report Excel cache

Project-level detailed, global and current-view Excel exports share a backend file cache.
The default is **10 completed workbooks per project**, expiring **24 hours after generation**.
The least recently downloaded workbook is evicted first. Download requests update a persisted
last-download timestamp; status checks and cache lookups do not. Files never downloaded (including
legacy metadata without a download timestamp) use their generation time for eviction. Expiration
remains measured from generation. The General Report FAQs describe this behavior without deployment settings.

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `MONITOOL_EXPORT_CACHE_DIR` | `/tmp/monitool-exports` | Dedicated writable cache directory |
| `MONITOOL_EXPORT_CACHE_MAX_FILES` | `10` | Positive maximum completed workbooks per project |
| `MONITOOL_EXPORT_CACHE_TTL_HOURS` | `24` | Positive expiration period, measured from generation |
| `MONITOOL_EXPORT_CACHE_MAX_BYTES` | `0` | Optional global workbook byte limit; zero disables it |

These settings belong to the Docker deployment, not the application’s administrator interface.
The Compose templates mount a named `export_cache` volume at `/var/cache/monitool-exports`.
Use a dedicated directory and **one API process per cache volume**: generation deduplication
and file eviction are coordinated in that process. Multiple replicas would require a shared
job lock and cache index before using the same volume. Temporary generation files need additional
free space beyond the completed-file limits. Existing country-based files from the previous export
implementation are not reused; they can be removed during deployment after active downloads finish.

Cache keys include the full project ID, export mode, language, periodicity and normalized date/site
filters. The frontend passes those same criteria to generation, progress, check and file requests.
Current-view exports additionally hash their submitted rows, headings and indentation; they remain
snapshots of the displayed report, so refresh the report to include changes made since it was displayed.
Multi-project indicator/cross-cutting exports are outside this project-level cache policy.

Successful project/input writes (including bulk imports, clones and deletions) invalidate all
exports for the affected project. Shared indicator or theme changes conservatively invalidate all
project exports. Calculation-cache versions change at the same time. Jobs whose source changes during
generation cannot publish their output. Project access is checked on every cached request.

A persisted CouchDB changes checkpoint is replayed at startup and before cache access, covering writes
made while the API was stopped or through other database clients. A minute-based sweep expires files
and replays changes even when there are no downloads. An absent checkpoint invalidates persisted files;
if CouchDB is unavailable, downloads fail rather than serving files with unverified freshness.
To reset the cache after replacing/restoring a database, stop the API, empty the dedicated cache directory,
then restart. Do not point two environments/databases at the same cache volume.

Global sizing: the per-project count does not bound total storage across projects. Estimate required
space as `active projects × 10 × representative workbook size`, plus headroom for temporary files.
Measure directory size (`du -sh /var/cache/monitool-exports`) and workbook sizes on the deployment volume
before agreeing a global budget with MdM. No production sizing data is available in this repository,
so the global limit is configurable but disabled by default. When enabled, it evicts completed files
across projects by last download time; an individual export larger than the entire budget fails with HTTP 507.
A database outage or filesystem failure is surfaced
as an export error; regeneration failures are not cached.

Verification: `cd api && npm run test:export` runs isolated cache, checkpoint and Excel route tests
without a live CouchDB or reporting subprocess. `npm run build` verifies backend compilation.
