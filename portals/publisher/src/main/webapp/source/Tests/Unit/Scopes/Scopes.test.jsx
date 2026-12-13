/*
 * Copyright (c) 2026, WSO2 LLC. (http://www.wso2.org) All Rights Reserved.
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
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { IntlProvider } from 'react-intl';
import { MemoryRouter } from 'react-router-dom';
import { APIProvider } from 'AppComponents/Apis/Details/components/ApiContext';
import Scopes from '../../../src/app/components/Apis/Details/Scopes/Scopes';

jest.mock('AppData/api', () => {
    const MockApi = jest.fn();
    MockApi.CONSTS = { APIProduct: 'APIProduct' };
    return { __esModule: true, default: MockApi };
});

jest.mock('AppData/AuthManager', () => ({
    isRestricted: jest.fn(() => false),
}));

const api = {
    id: 'api-1',
    apiType: 'API',
    isRevision: false,
    isMCPServer: () => false,
    getSettings: () => Promise.resolve({ portalConfigurationOnlyModeEnabled: false }),
    scopes: [
        {
            scope: {
                name: 'pizza_read',
                displayName: 'Pizza Read Access',
                description: 'read pizzas',
                bindings: ['admin'],
            },
            shared: false,
        },
        {
            scope: {
                name: 'order_pizza',
                displayName: 'order_pizza',
                description: 'order pizzas',
                bindings: ['admin', 'Internal/subscriber'],
            },
            shared: false,
        },
        {
            scope: {
                name: 'shared_scope',
                displayName: 'A Shared Scope',
                description: 'comes from the shared scopes',
                bindings: [],
            },
            shared: true,
        },
    ],
    operations: [{ verb: 'POST', target: '/order', scopes: ['order_pizza'] }],
};

const renderScopes = async () => {
    await act(async () => {
        render(
            <IntlProvider locale='en'>
                <MemoryRouter>
                    <APIProvider value={{ api }}>
                        <Scopes />
                    </APIProvider>
                </MemoryRouter>
            </IntlProvider>,
        );
    });
};

describe('Local scopes table', () => {
    test('shows the display name next to the scope name', async () => {
        await renderScopes();
        const headers = screen.getAllByRole('columnheader').map((header) => header.textContent);
        expect(headers.indexOf('Display Name')).toBe(headers.indexOf('Name') + 1);
        expect(screen.getByText('Pizza Read Access')).toBeTruthy();
    });

    test('does not list shared scopes', async () => {
        await renderScopes();
        expect(screen.queryByText('A Shared Scope')).toBeNull();
    });

    test('keeps using the scope name for the usage list and the edit link', async () => {
        await renderScopes();
        expect(screen.getByText('POST /order')).toBeTruthy();
        expect(screen.getByLabelText('Edit pizza_read')).toBeTruthy();
        expect(screen.getByLabelText('Edit order_pizza')).toBeTruthy();
    });
});
