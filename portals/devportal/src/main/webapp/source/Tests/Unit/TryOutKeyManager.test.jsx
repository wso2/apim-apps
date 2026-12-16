/*
 * Copyright (c) 2026, WSO2 Inc. (http://www.wso2.org) All Rights Reserved.
 *
 * WSO2 Inc. licenses this file to you under the Apache License,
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

import React from 'react';
import renderer from 'react-test-renderer';
import { IntlProvider } from 'react-intl';
import SelectAppPanel from '../../src/app/components/Shared/ApiTryOut/SelectAppPanel';
import getEligibleKeyManagers from '../../src/app/components/Shared/ApiTryOut/getEligibleKeyManagers';
import TryOutController from '../../src/app/components/Shared/ApiTryOut/TryOutController';
import Api from '../../src/app/data/api';
import Application from '../../src/app/data/Application';

jest.mock('../../src/app/data/api', () => jest.fn());
jest.mock('../../src/app/data/Application', () => ({ get: jest.fn() }));
jest.mock('AppData/AuthManager', () => ({ getUser: () => ({ username: 'subscriber' }) }));
jest.mock('AppComponents/Shared/ApiTryOut/AdvertiseDetailsPanel', () => () => null);
jest.mock('AppComponents/Shared/Alert', () => ({ error: jest.fn() }));
jest.mock('../../src/app/components/Shared/Progress', () => () => null);

jest.mock('@mui/material/TextField', () => 'text-field');
jest.mock('@mui/material/MenuItem', () => 'menu-item');

const resident = { name: 'Resident Key Manager', enabled: true, enableTokenGeneration: true };
const external = { ...resident, name: 'Keycloak', displayName: 'External IdP' };
const managers = [
    resident,
    external,
    { ...external, name: 'Disabled', enabled: false },
    { ...external, name: 'Manual tokens only', enableTokenGeneration: false },
    { ...external, name: 'Exchange only', tokenType: 'EXCHANGED' },
];

it.each([
    [['all'], [resident, external]],
    [['Keycloak'], [external]],
    [[], []],
    [undefined, [resident]],
])('honors API and direct token eligibility for %p', (allowed, expected) => {
    expect(getEligibleKeyManagers(managers, allowed)).toEqual(expected);
});

it('offers both OAuth managers and forwards the chosen manager name', () => {
    const handleChanges = jest.fn();
    const panel = renderer.create(
        <IntlProvider locale='en'>
            <SelectAppPanel
                allApplications={[{ applicationId: 'app', name: 'Subscribed app' }]}
                selectedApplication='app'
                selectedKeyType='PRODUCTION'
                selectedKeyManager='Resident Key Manager'
                keyManagers={getEligibleKeyManagers(managers, ['all'])}
                handleChanges={handleChanges}
            />
        </IntlProvider>,
    );
    const selector = panel.root.findAllByType('text-field').find((field) => field.props.name === 'selectedKeyManager');
    expect(selector).toBeDefined();
    expect(selector.findAllByType('menu-item').map((item) => item.props.value)).toEqual(['Resident Key Manager', 'Keycloak']);
    const event = { target: { name: 'selectedKeyManager', value: 'Keycloak' } };
    selector.props.onChange(event);
    expect(handleChanges).toHaveBeenCalledWith(event);
});

async function renderConsole({
    allowed = 'all', status = 'UNBLOCKED', grants = ['client_credentials'], keyType = 'PRODUCTION',
} = {}) {
    const subscription = { applicationId: 'app', status, applicationInfo: { applicationId: 'app', name: 'App' } };
    const other = { ...subscription, applicationId: 'other', applicationInfo: { applicationId: 'other', name: 'Other' } };
    Api.mockImplementation(() => ({
        getKeyManagers: async () => ({ body: { list: managers } }),
        getSubscriptions: async () => ({ obj: { list: [subscription, other] } }),
    }));
    const externalKey = {
        keyType,
        consumerKey: 'external-client',
        ...(grants === null ? {} : { supportedGrantTypes: grants }),
        token: { accessToken: 'external-token' },
    };
    const generateToken = jest.fn().mockResolvedValue({ accessToken: 'new-token' });
    Application.get.mockResolvedValue({
        getKeys: async (type) => new Map(type === keyType ? [['Keycloak', externalKey]] : []),
        generateToken,
    });
    const setProductionAccessToken = jest.fn();
    const setSandboxAccessToken = jest.fn();
    function Console() {
        const [selectedType, setSelectedType] = React.useState('PRODUCTION');
        return (
            <IntlProvider locale='en'>
                <TryOutController
                    api={{
                        id: 'api', lifeCycleStatus: 'PUBLISHED', keyManagers: [allowed], securityScheme: ['oauth2'],
                    }}
                    securitySchemeType='OAUTH'
                    selectedKeyType={selectedType}
                    scopes={[]}
                    setSelectedKeyType={(type) => setSelectedType(type)}
                    setSelectedEnvironment={jest.fn()}
                    setProductionAccessToken={setProductionAccessToken}
                    setSandboxAccessToken={setSandboxAccessToken}
                    setProductionApiKey={jest.fn()}
                    setSandboxApiKey={jest.fn()}
                    setKeys={jest.fn()}
                />
            </IntlProvider>
        );
    }
    let panel;
    await renderer.act(async () => { panel = renderer.create(<Console />); });
    const testKey = () => panel.root.findAllByType('button').find((node) => node.props.id === 'gen-test-key');
    const change = (name, value) => renderer.act(async () => {
        panel.root.findByType(SelectAppPanel).props.handleChanges({ target: { name, value } });
    });
    return {
        panel, testKey, change, generateToken, setProductionAccessToken, setSandboxAccessToken,
    };
}

it.each(['all', 'Keycloak'])('requests the external token with API setting %s', async (allowed) => {
    const {
        panel, testKey, generateToken, setProductionAccessToken,
    } = await renderConsole({ allowed });
    const selector = panel.root.findAllByType('text-field').find((field) => field.props.name === 'selectedKeyManager');
    if (allowed === 'all') {
        expect(testKey().props.disabled).toBe(true);
        await renderer.act(async () => {
            selector.props.onChange({ target: { name: 'selectedKeyManager', value: 'Keycloak' } });
        });
    } else {
        expect(selector).toBeUndefined();
        expect(panel.root.findByType(SelectAppPanel).props.selectedKeyManager).toBe('Keycloak');
    }
    expect(setProductionAccessToken).toHaveBeenLastCalledWith('external-token');
    expect(testKey().props.disabled).toBe(false);
    await renderer.act(async () => { testKey().props.onClick(); });
    expect(generateToken).toHaveBeenCalledWith('Keycloak', 'PRODUCTION', 3600, [], undefined, undefined, '');
    expect(setProductionAccessToken).toHaveBeenLastCalledWith('new-token');
});

it('selects the sandbox mapping for a production-blocked subscription', async () => {
    const { panel, testKey, generateToken } = await renderConsole({
        allowed: 'Keycloak', status: 'PROD_ONLY_BLOCKED', keyType: 'SANDBOX',
    });
    expect(panel.root.findByType(SelectAppPanel).props.selectedKeyType).toBe('SANDBOX');
    expect(testKey().props.disabled).toBe(false);
    await renderer.act(async () => { testKey().props.onClick(); });
    expect(generateToken).toHaveBeenCalledWith('Keycloak', 'SANDBOX', 3600, [], undefined, undefined, '');
});

it.each([[null, false], [[], true], [['password'], true]])('honors single-manager grant metadata %p', async (grants, disabled) => {
    const { testKey } = await renderConsole({ allowed: 'Keycloak', grants });
    expect(testKey().props.disabled).toBe(disabled);
});

it.each([
    ['selectedApplication', 'other'],
    ['selectedKeyManager', 'Resident Key Manager'],
    ['selectedKeyType', 'SANDBOX'],
])('discards the pending token after changing %s', async (name, value) => {
    const {
        testKey, change, generateToken, setProductionAccessToken, setSandboxAccessToken,
    } = await renderConsole();
    await change('selectedKeyManager', 'Keycloak');
    let finish;
    generateToken.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await renderer.act(async () => { testKey().props.onClick(); });
    await change(name, value);
    await renderer.act(async () => { finish({ accessToken: 'stale-token' }); });
    expect(setProductionAccessToken).not.toHaveBeenCalledWith('stale-token');
    expect(setSandboxAccessToken).not.toHaveBeenCalledWith('stale-token');
});
