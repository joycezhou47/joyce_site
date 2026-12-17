from django.test import TestCase, override_settings

from .models import Answer, Question, Quiz


@override_settings(ALLOWED_HOSTS=["testserver", "localhost"])
class FunnyQuizAug01Tests(TestCase):
    def test_seeded_quiz_and_questions_exist(self):
        self.assertEqual(Quiz.objects.count(), 1)
        self.assertEqual(Question.objects.count(), 4)
        self.assertEqual(Answer.objects.count(), 16)

    def test_quiz_list_and_search(self):
        response = self.client.get("/funnyquiz/")
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "你TM真的是多大的么！")
        self.assertContains(response, "/funnyquiz/True_UofTer/")

        filtered = self.client.get("/funnyquiz/?query=不存在")
        self.assertEqual(filtered.status_code, 200)
        self.assertNotContains(filtered, "你TM真的是多大的么！")

    def test_quiz_welcome_displays_real_question_and_scores_answers(self):
        get_resp = self.client.get("/funnyquiz/True_UofTer/")
        self.assertEqual(get_resp.status_code, 200)
        self.assertEqual(get_resp.cookies["clicked"].value, "0")

        correct_answer = Answer.objects.filter(IsCorrectAnswer=True).first()
        wrong_answer = Answer.objects.filter(IsCorrectAnswer=False).first()

        post_correct = self.client.post(
            "/funnyquiz/True_UofTer/",
            {"answer": str(correct_answer.pk)},
        )
        self.assertEqual(post_correct.status_code, 200)
        self.assertEqual(post_correct.cookies["clicked"].value, "1")

        post_wrong = self.client.post(
            "/funnyquiz/True_UofTer/",
            {"answer": str(wrong_answer.pk)},
        )
        self.assertEqual(post_wrong.status_code, 200)
        self.assertEqual(post_wrong.cookies["clicked"].value, "1")

    def test_quiz_result_page(self):
        self.client.get("/funnyquiz/True_UofTer/")
        res = self.client.post("/funnyquiz/True_UofTer/result/")
        self.assertEqual(res.status_code, 200)
        self.assertContains(res, "Total completions:")
        self.assertContains(res, "Play again?")

    def test_unknown_quiz_returns_404(self):
        response = self.client.get("/funnyquiz/does-not-exist/")
        self.assertEqual(response.status_code, 404)
