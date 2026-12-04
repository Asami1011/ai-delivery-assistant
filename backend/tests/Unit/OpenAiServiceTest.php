<?php

namespace Tests\Unit;

use App\Services\OpenAiService;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class OpenAiServiceTest extends TestCase
{
    public function test_it_sends_the_selected_model_and_prompt_to_the_configured_provider(): void
    {
        Config::set([
            'services.openai.api_key' => 'test-only',
            'services.openai.base_url' => 'https://example.test/v1',
            'services.openai.model' => 'test-model',
        ]);

        Http::preventStrayRequests();
        Http::fake([
            'https://example.test/v1/chat/completions' => Http::response([
                'choices' => [['message' => ['content' => '# Example tasks']]],
            ]),
        ]);

        $result = (new OpenAiService)->generate('task_breakdown', 'Example requirements');

        $this->assertSame('openai', $result['mode']);
        $this->assertSame('# Example tasks', $result['output_markdown']);
        Http::assertSentCount(1);
        Http::assertSent(fn (Request $request): bool => $request['model'] === 'test-model'
            && str_contains($request['messages'][0]['content'], 'prioritized implementation tasks')
            && $request['messages'][1]['content'] === 'Example requirements');
    }
}
