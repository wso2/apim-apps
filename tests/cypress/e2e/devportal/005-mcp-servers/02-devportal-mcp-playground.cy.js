/*
 * Copyright (c) 2026, WSO2 LLC. (https://www.wso2.com) All Rights Reserved.
 *
 * WSO2 LLC. licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied. See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import Utils from "@support/utils";

const largeTimeout = { timeout: Cypress.env('largeTimeout') || 30000 };

/**
 * Mocks the actual tool invocation (tools/call) with a canned success result, leaving
 * initialize/notifications/tools-list to pass through untouched - the gateway answers
 * those directly from the MCP server's own stored metadata, never touching the backend.
 * tools/call is the only step that would otherwise reach the (placeholder, unreachable)
 * backend URL, so intercepting just that call here means no real backend is ever needed.
 */
function mockToolCallSuccess() {
    cy.intercept('POST', '**/mcp', (req) => {
        if (req.body && req.body.method === 'tools/call') {
            req.reply({
                statusCode: 200,
                body: {
                    jsonrpc: '2.0',
                    id: req.body.id,
                    result: {
                        content: [{ type: 'text', text: JSON.stringify({ mockToolResult: 'success-verified' }) }],
                        isError: false,
                    },
                },
            });
        } else {
            req.continue();
        }
    }).as('mcpToolCall');
}

describe("devportal-005-02 : DevPortal MCP Playground — connect and invoke a tool", () => {
    const { publisher, developer, password } = Utils.getUserInfo();
    const appName = Utils.generateName();
    const appDescription = 'Test app for MCP Playground';
    let mcpId;
    let sourceApiId;

    Cypress.on('uncaught:exception', () => false);

    beforeEach(() => {
        cy.loginToPublisher(publisher, password);
    });

    it.only("MCP Playground connects and invokes a tool after subscribing", () => {
        Utils.createMockToolMcpServer().then(({ mcpId: createdId, sourceApiId: createdSrcId }) => {
            mcpId = createdId;
            sourceApiId = createdSrcId;

            mockToolCallSuccess();

            // Switch to the DevPortal as the developer user.
            cy.logoutFromPublisher();
            cy.loginToDevportal(developer, password);

            // MCPTryOut.jsx builds the playground URL straight from api.endpointURLs
            // with no fallback ("undefined/mcp" if the "Default" environment entry
            // isn't populated yet), and that field is only ever fetched once per page
            // load - there's no in-page retry if it loses this race. Since this MCP
            // server was only just deployed and published a few REST calls ago, poll
            // the same field via REST (reusing the devportal session's own
            // cookie-derived token, see Utils.getApiToken) until it's actually ready
            // BEFORE ever visiting a page that fetches it, instead of racing a fixed
            // sleep against the backend or checking after the SPA has already cached
            // a stale (empty) copy.
            // Plain cy.* chains only (no Utils.getApiToken(), which returns a
            // Cypress.Promise and must not be mixed with queued cy commands).
            const waitForMcpEndpointUrl = (retriesLeft = 15) => cy.getCookie('WSO2_AM_TOKEN_1_Default').then((p1) => cy.getCookie('AM_ACC_TOKEN_DEFAULT_P2').then((p2) => {
                expect(p1 && p1.value && p2 && p2.value, 'devportal auth cookies').to.be.ok;
                return cy.request({
                    method: 'GET',
                    url: `${Cypress.config().baseUrl}/api/am/devportal/v3/mcp-servers/${mcpId}`,
                    auth: { bearer: `${p1.value}${p2.value}` },
                    failOnStatusCode: false,
                }).then((resp) => {
                    const endpointURLs = (resp.body && resp.body.endpointURLs) || [];
                    const defaultEnv = endpointURLs.find((e) => e.environmentName === 'Default');
                    const ready = !!(defaultEnv && defaultEnv.URLs && (defaultEnv.URLs.https || defaultEnv.URLs.http));
                    if (!ready && retriesLeft > 0) {
                        return cy.wait(1000).then(() => waitForMcpEndpointUrl(retriesLeft - 1));
                    }
                    return cy.wrap(ready, { log: false });
                });
            }));
            waitForMcpEndpointUrl().then((ready) => {
                expect(ready, 'MCP server endpoint URL should be populated before opening the playground').to.be.true;
            });

            // Create an application and subscribe to the MCP server.
            cy.createApp(appName, appDescription);
            cy.visit(`/devportal/mcp-servers/${mcpId}/overview?tenant=carbon.super`, largeTimeout);
            cy.get('#left-menu-credentials', largeTimeout).click();
            cy.get('#application-subscribe', largeTimeout).click();
            cy.get('.MuiAutocomplete-popper li', largeTimeout).contains(appName).click();
            cy.get('#subscribe-to-api-btn').click();
            cy.get('#subscription-table td', largeTimeout).contains(appName).should('exist');

            // Generate production OAuth keys for the application so that
            // "GET TEST KEY" in the playground Configuration drawer can issue a token.
            cy.get(`#${appName}-PK`).click();
            cy.get('#generate-keys').click();
            cy.get('[data-testid="create-secret-button"]', largeTimeout).should('be.visible').and('not.be.disabled').click();
            // The generated secret is only shown once, in this dialog — capture it now,
            // since "GET TEST KEY" below re-prompts for the consumer secret (multiple secrets mode).
            cy.get('[data-testid="secret-dialog-close"]', { timeout: 30000 }).should('be.visible');
            cy.get('#bootstrap-input').invoke('val').then((generatedSecret) => {
                Cypress.env('consumerSecret', generatedSecret);
            });
            cy.get('[data-testid="secret-dialog-close"]').click();
            cy.get('#consumer-key', largeTimeout).should('exist');

            // Navigate to the MCP Playground.
            cy.visit(`/devportal/mcp-servers/${mcpId}/overview?tenant=carbon.super`, largeTimeout);
            cy.contains('button', /try out/i, largeTimeout).click();
            cy.url({ timeout: 15000 }).should('match', /mcp-playground/);

            // The Connect button is disabled until an access token is configured.
            // Open the Configuration drawer and generate a test token.
            cy.get('[data-testid="configuration-button"]', largeTimeout).should('be.visible').click();
            cy.get('#api-chat-configure-key-drawer', largeTimeout).should('be.visible');

            // Wait for TryOutController to load subscriptions and key state, then generate a token.
            cy.get('#gen-test-key', { timeout: 30000 }).should('not.be.disabled').click();
            // Multiple-secrets mode re-prompts for the consumer secret before issuing the token.
            cy.get('#consumerSecretInput', { timeout: 30000 }).should('be.visible').clear().then(($input) => {
                const secretToType = Cypress.env('consumerSecret');
                expect(secretToType, 'consumerSecret should be set before generating the test key').to.exist;
                cy.wrap($input).type(secretToType);
            });
            cy.get('[role="dialog"]').contains('button', 'Generate').should('not.be.disabled').click();
            cy.get('#accessTokenInput', { timeout: 30000 }).invoke('val').should('not.be.empty');

            // Close the drawer — the token is now wired to the playground.
            cy.get('[data-testid="key-details-save"]').click();

            // Connect to the MCP server.
            cy.contains('button', 'Connect', largeTimeout).should('not.be.disabled').click();
            cy.contains('button', 'Disconnect', { timeout: 30000 }).should('be.visible');

            // Tools are not fetched automatically — click "List Tools" to retrieve them.
            cy.contains('button', 'List Tools', { timeout: 15000 }).click();

            cy.contains(Utils.getMockToolName(), { timeout: 15000 }).click();
            cy.contains('button', 'Run Tool', { timeout: 15000 }).should('not.be.disabled').click();

            // The mocked tools/call response should render as a successful result.
            cy.wait('@mcpToolCall');
            cy.contains('Tool Result', { timeout: 30000 }).should('be.visible');
            cy.contains('success-verified', { timeout: 15000 }).should('be.visible');
        });
    });

    afterEach(() => {
        const baseUrl = Cypress.config().baseUrl;
        const { carbonUsername, carbonPassword } = Utils.getUserInfo();

        // Deletes the MCP server and source API via admin Basic Auth. logoutFromPublisher()
        // only ends the publisher app's own session, not the underlying SSO session, so
        // re-visiting /publisher auto-authenticates as whoever is still logged in
        // (developer) instead of showing a fresh login form - cy.loginToPublisher would
        // silently fail here. Basic Auth sidesteps the cookie/session dance entirely.
        //
        // Deleting the application doesn't synchronously clear its subscription record -
        // an active subscription blocks MCP server deletion with a 409 for a short window
        // after the app delete - so retry a few times with a short wait to absorb that
        // propagation delay before giving up.
        const deleteMcpServerWithRetry = (idToDelete, retriesLeft) => {
            if (retriesLeft === undefined) retriesLeft = 5;
            cy.request({
                method: 'DELETE',
                url: `${baseUrl}/api/am/publisher/v4/mcp-servers/${idToDelete}`,
                auth: { username: carbonUsername, password: carbonPassword },
                failOnStatusCode: false,
            }).then((resp) => {
                if (resp.status === 409 && retriesLeft > 0) {
                    cy.wait(2000);
                    deleteMcpServerWithRetry(idToDelete, retriesLeft - 1);
                }
            });
        };

        const deleteApiResources = () => {
            if (mcpId) {
                deleteMcpServerWithRetry(mcpId);
                mcpId = null;
            }
            if (sourceApiId) {
                cy.request({
                    method: 'DELETE',
                    url: `${baseUrl}/api/am/publisher/v4/apis/${sourceApiId}`,
                    auth: { username: carbonUsername, password: carbonPassword },
                    failOnStatusCode: false,
                });
                sourceApiId = null;
            }
        };

        // Delete the application over REST with the still-logged-in devportal session's
        // own token: looks the app up by name (up to 100, not just the first UI page)
        // and doesn't depend on the list's render timing. Falls back to the UI command
        // if the token or lookup isn't usable.
        cy.getCookie('WSO2_AM_TOKEN_1_Default').then((p1) => cy.getCookie('AM_ACC_TOKEN_DEFAULT_P2').then((p2) => {
            if (!(p1 && p1.value && p2 && p2.value)) {
                cy.deleteApp(appName);
                return;
            }
            const auth = { bearer: `${p1.value}${p2.value}` };
            cy.request({
                method: 'GET',
                url: `${baseUrl}/api/am/devportal/v3/applications?limit=100&query=${encodeURIComponent(appName)}`,
                auth,
                failOnStatusCode: false,
            }).then((appsResp) => {
                if (appsResp.status !== 200) {
                    cy.deleteApp(appName);
                    return;
                }
                const app = ((appsResp.body && appsResp.body.list) || []).find((a) => a.name === appName);
                if (app) {
                    cy.request({
                        method: 'DELETE',
                        url: `${baseUrl}/api/am/devportal/v3/applications/${app.applicationId}`,
                        auth,
                        failOnStatusCode: false,
                    });
                }
            });
        }));
        deleteApiResources();
    });
});
