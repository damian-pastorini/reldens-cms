/**
 *
 * Reldens - Dynamic Form Renderer Test
 *
 */

const mustache = require('mustache');
const { EventsManager } = require('@reldens/utils');
const { TestRunner, assert } = require('@reldens/storage/tests/utils/test-runner');
const { DynamicFormRenderer } = require('../../lib/dynamic-form-renderer');
const { TemplateEngine } = require('../../lib/template-engine');

class DynamicFormRendererTest
{

    constructor()
    {
        this.runner = new TestRunner();
        this.formConfig = {form_key: 'contactForm'};
        this.renderer = new DynamicFormRenderer({
            renderEngine: mustache,
            getPartials: () => ({}),
            projectRoot: process.cwd(),
            events: new EventsManager()
        });
        this.templateEngine = new TemplateEngine({renderEngine: mustache});
        this.lessThan = String.fromCharCode(60);
        this.greaterThan = String.fromCharCode(62);
    }

    async run()
    {
        this.runner.suite('DynamicFormRenderer');
        await this.testFormErrorMessage();
        return this.runner.getResults();
    }

    async renderFinalPage(formError, attributes = {})
    {
        let request = {query: {'form-error': formError, 'form-key': 'contactForm'}, marker: 'LEAKED'};
        return mustache.render(
            this.templateEngine.unescapeHtml(
                await this.renderer.renderForm(this.formConfig, [], 'default', request, attributes)
            ),
            request
        );
    }

    async testFormErrorMessage()
    {
        this.runner.group('form error message from the query string');
        await this.runner.test('should show a plain message as it was sent', async () => {
            let finalPage = await this.renderFinalPage('Required fields missing: Email Address');
            assert.ok(finalPage.includes('Required fields missing: Email Address'));
        });
        await this.runner.test('should not let the message create HTML elements after the final render', async () => {
            let finalPage = await this.renderFinalPage(
                this.lessThan+'b id="probe"'+this.greaterThan+'probe'+this.lessThan+'img src=x onerror=alert(1)'
                +this.greaterThan
            );
            assert.ok(!finalPage.includes(this.lessThan+'b id="probe"'));
            assert.ok(!finalPage.includes(this.lessThan+'img src=x'));
            assert.ok(finalPage.includes('&lt;b id'));
        });
        await this.runner.test('should not let the message run Mustache tags in the final render', async () => {
            let finalPage = await this.renderFinalPage('{{marker}} {{{marker}}} {{#marker}}x{{/marker}}');
            assert.ok(!finalPage.includes('LEAKED'));
            assert.ok(finalPage.includes('&#123;&#123;marker&#125;&#125;'));
        });
        await this.runner.test('should not put the message value in the rendered form', async () => {
            let formResult = await this.renderer.renderForm(
                this.formConfig,
                [],
                'default',
                {query: {'form-error': '[url(/anything)] [translate(any.key)]', 'form-key': 'contactForm'}}
            );
            assert.ok(!formResult.includes('[url(/anything)]'));
            assert.ok(!formResult.includes('[translate(any.key)]'));
        });
        await this.runner.test('should keep the literal entity text of the message as text', async () => {
            let finalPage = await this.renderFinalPage('&lt;i&gt;');
            assert.ok(!finalPage.includes(this.lessThan+'i'+this.greaterThan));
            assert.ok(finalPage.includes('&amp;lt;i&amp;gt;'));
        });
        await this.runner.test('should show the error message of the form attributes instead of the query', async () => {
            let finalPage = await this.renderFinalPage('from the query', {errorMessage: 'Custom form message'});
            assert.ok(finalPage.includes('Custom form message'));
            assert.ok(!finalPage.includes('from the query'));
        });
        await this.runner.test('should hide the message when the query has no form key', async () => {
            let formResult = await this.renderer.renderForm(
                this.formConfig,
                [],
                'default',
                {query: {'form-error': 'ignored'}}
            );
            assert.ok(!formResult.includes('form-error'));
        });
    }

}

module.exports.DynamicFormRendererTest = DynamicFormRendererTest;
